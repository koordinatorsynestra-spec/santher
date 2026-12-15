'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  STUDIO_LIST,
  STUDIO_SLUG_TO_ID,
  useWorkspaceStore,
  type StudioId,
  type StudioSlug,
} from '@/lib/workspace-store';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import {
  normalizeAppSettingsStudioId,
  type PaymentCategory,
  type PaymentStatus,
  type ScheduledPaymentItem,
} from '@/lib/persistence-audit-utils';
import { filterActiveStudios } from '@/lib/studio-archive-guard';

type ViewMode = 'monthly' | 'annual';
type SaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error';

const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const WEEKDAYS_MON = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const;
const WEEKDAYS_SHORT = ['S', 'S', 'R', 'K', 'J', 'S', 'M'] as const;

const CATEGORY_OPTIONS: readonly PaymentCategory[] = [
  'Freelance',
  'Subscription',
  'Operasional',
];

const CATEGORY_DOT_STYLES: Record<PaymentCategory, string> = {
  Freelance: 'bg-[#845E7D]',
  Subscription: 'bg-zinc-900 dark:bg-zinc-100',
  Operasional: 'bg-[#7CA982]',
};

const CATEGORY_BADGE_STYLES: Record<PaymentCategory, string> = {
  Freelance: 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0] border-[#845E7D]/30',
  Subscription:
    'bg-zinc-900/10 text-zinc-800 dark:bg-white/15 dark:text-zinc-100 border-zinc-300/40 dark:border-white/15',
  Operasional: 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border-[#7CA982]/30',
};

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

function formatIDR(amount: number): string {
  return idrFormatter.format(Number.isFinite(amount) ? amount : 0);
}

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

function toDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function toPeriodKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

function parsePeriodKey(periodKey: string): { year: number; monthIndex: number } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec((periodKey ?? '').trim());
  if (!match) {
    const now = new Date();
    return {
      year: now.getFullYear(),
      monthIndex: now.getMonth(),
    };
  }
  return {
    year: Number(match[1]),
    monthIndex: Number(match[2]) - 1,
  };
}

function dateToLocalKey(date: Date): string {
  return toDateKey(date.getFullYear(), date.getMonth(), date.getDate());
}

function diffDaysBetweenKeys(targetKey: string, baseKey: string): number {
  const [ty, tm, td] = targetKey.split('-').map(Number);
  const [by, bm, bd] = baseKey.split('-').map(Number);
  const targetMs = new Date(ty, tm - 1, td).getTime();
  const baseMs = new Date(by, bm - 1, bd).getTime();
  return Math.round((targetMs - baseMs) / (1000 * 60 * 60 * 24));
}

function formatDateHeading(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function buildMonthGrid(year: number, monthIndex: number): Array<number | null> {
  const firstDayOfMonth = new Date(year, monthIndex, 1).getDay();
  const leadingEmpty = (firstDayOfMonth + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  const cells: Array<number | null> = [];
  for (let i = 0; i < leadingEmpty; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(day);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

const INPUT_CLASS =
  'w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 transition-colors focus:border-zinc-900 dark:focus:border-white focus:outline-none';

type PendingSaveBatch =
  | {
      kind: 'put';
      studioSlug: string;
      entries: Array<{ periodKey: string; items: ScheduledPaymentItem[] }>;
    }
  | {
      kind: 'move';
      studioSlug: string;
      sourcePeriodKey: string;
      targetPeriodKey: string;
      item: ScheduledPaymentItem;
    };

export default function PaymentCalendarPage() {
  const {
    store,
    hydrated,
    viewerTier,
    allowedStudioIds,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    setActiveStudio,
  } = useWorkspaceStore();

  const currentViewer = store.currentViewer;

  // Compute selectable studios (excluding archived studios for ALL roles including Tier 1)
  const calendarAllowedStudioIds = useMemo<StudioId[]>(() => {
    if (viewerTier === 1) {
      return filterActiveStudios(STUDIO_LIST, store.studioProfiles);
    }
    const merged = new Set<StudioId>();
    if (viewerTier === 2 || viewerTier === 3) {
      for (const id of allowedStudioIds) merged.add(id);
    }
    const finSlugs = currentViewer?.financeStudios ?? [];
    for (const slug of finSlugs) {
      const mapped = STUDIO_SLUG_TO_ID[slug as StudioSlug];
      if (mapped) merged.add(mapped);
    }
    if (merged.size === 0 && allowedStudioIds.length > 0) {
      for (const id of allowedStudioIds) merged.add(id);
    }
    return filterActiveStudios(
      STUDIO_LIST.filter((id) => merged.has(id)),
      store.studioProfiles
    );
  }, [
    viewerTier,
    allowedStudioIds,
    currentViewer?.financeStudios,
    store.studioProfiles,
  ]);

  const [selectedCalendarStudio, setSelectedCalendarStudio] =
    useState<StudioId | null>(null);

  const studioId: StudioId = useMemo(() => {
    if (
      selectedCalendarStudio &&
      calendarAllowedStudioIds.includes(selectedCalendarStudio)
    ) {
      return selectedCalendarStudio;
    }
    if (calendarAllowedStudioIds.includes(store.activeStudio)) {
      return store.activeStudio;
    }
    return calendarAllowedStudioIds[0] ?? store.activeStudio;
  }, [selectedCalendarStudio, calendarAllowedStudioIds, store.activeStudio]);

  const canonicalStudioSlug = useMemo(
    () => normalizeAppSettingsStudioId(studioId),
    [studioId]
  );

  const handleSelectCalendarStudio = useCallback(
    (next: StudioId) => {
      if (!calendarAllowedStudioIds.includes(next)) return;
      setSelectedCalendarStudio(next);
      setActiveStudio(next);
    },
    [calendarAllowedStudioIds, setActiveStudio]
  );

  const [todayKey] = useState<string>(() => dateToLocalKey(new Date()));
  const initialPeriod = useMemo(
    () => parsePeriodKey(activePeriodKey || '2026-11'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [year, setYear] = useState<number>(initialPeriod.year);
  const [monthIndex, setMonthIndex] = useState<number>(initialPeriod.monthIndex);
  const [viewMode, setViewMode] = useState<ViewMode>('monthly');

  // Sync calendar month/year when global activePeriodKey changes
  const lastGlobalPeriodRef = useRef<string>(activePeriodKey);
  useEffect(() => {
    if (!activePeriodKey || activePeriodKey === lastGlobalPeriodRef.current) {
      return;
    }
    lastGlobalPeriodRef.current = activePeriodKey;
    const parsed = parsePeriodKey(activePeriodKey);
    setYear(parsed.year);
    setMonthIndex(parsed.monthIndex);
  }, [activePeriodKey]);

  const currentPeriodKey = useMemo(
    () => toPeriodKey(year, monthIndex),
    [year, monthIndex]
  );

  // Live persisted payments (NEVER overwritten with hardcoded fake seed data)
  const [payments, setPayments] = useState<ScheduledPaymentItem[]>([]);
  const [serverPeriodLocked, setServerPeriodLocked] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);

  const saveSeqRef = useRef<number>(0);
  const loadSeqRef = useRef<number>(0);
  const pendingRetryRef = useRef<PendingSaveBatch | null>(null);
  const paymentsRef = useRef<ScheduledPaymentItem[]>([]);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const { isBusy: isMutatingCalendar, runLocked: runCalendarMutationLocked } =
    useSubmitLock();

  const isReadOnlyLocked =
    serverPeriodLocked ||
    (currentPeriodKey === activePeriodKey && isPeriodLockedForCurrentUser);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [titleInput, setTitleInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<PaymentCategory>('Freelance');
  const [amountInput, setAmountInput] = useState('');
  const [statusInput, setStatusInput] = useState<PaymentStatus>('Pending');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editTitleDraft, setEditTitleDraft] = useState('');
  const [editCategoryDraft, setEditCategoryDraft] =
    useState<PaymentCategory>('Freelance');
  const [editAmountDraft, setEditAmountDraft] = useState('');
  const [editDateDraft, setEditDateDraft] = useState('');

  const [focusedDateKey, setFocusedDateKey] = useState<string>(() => {
    if (todayKey.startsWith(toPeriodKey(initialPeriod.year, initialPeriod.monthIndex))) {
      return todayKey;
    }
    return toDateKey(initialPeriod.year, initialPeriod.monthIndex, 1);
  });

  // Keep focusedDateKey inside viewed month when switching months
  useEffect(() => {
    const prefix = `${currentPeriodKey}-`;
    if (!focusedDateKey.startsWith(prefix)) {
      setFocusedDateKey(
        todayKey.startsWith(prefix) ? todayKey : `${currentPeriodKey}-01`
      );
    }
  }, [currentPeriodKey, focusedDateKey, todayKey]);

  // Live DB fetch on mount and whenever (currentPeriodKey/year, canonicalStudioSlug, viewMode) changes
  useEffect(() => {
    if (!hydrated || !canonicalStudioSlug) return;

    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    setSaveStatus('loading');
    setSaveError(null);
    pendingRetryRef.current = null;

    const query =
      viewMode === 'annual'
        ? `/api/finance/calendar?year=${year}&studioId=${encodeURIComponent(canonicalStudioSlug)}`
        : `/api/finance/calendar?periodKey=${encodeURIComponent(currentPeriodKey)}&studioId=${encodeURIComponent(canonicalStudioSlug)}`;

    void fetch(query, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          items?: ScheduledPaymentItem[];
          periodStatus?: string;
          updatedAt?: string | null;
          persisted?: boolean;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal memuat Kalender Pembayaran (HTTP ${res.status}).`
          );
        }
        const loadedItems = Array.isArray(json.items) ? json.items : [];
        paymentsRef.current = loadedItems;
        setPayments(loadedItems);
        setServerPeriodLocked(
          viewMode === 'monthly' &&
            json.periodStatus === 'LOCKED' &&
            viewerTier !== 1
        );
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
            : 'Gagal memuat data Kalender Pembayaran dari server.'
        );
      });

    return () => {
      controller.abort();
    };
  }, [
    hydrated,
    canonicalStudioSlug,
    currentPeriodKey,
    year,
    viewMode,
    viewerTier,
    reloadNonce,
  ]);

  const executePersistBatch = useCallback(
    (
      batch: PendingSaveBatch,
      rollbackPayments?: ScheduledPaymentItem[]
    ): Promise<void> => {
      const seq = ++saveSeqRef.current;
      setSaveStatus('saving');
      setSaveError(null);
      pendingRetryRef.current = batch;

      const nextPromise = persistQueueRef.current
        .catch(() => {
          // Ensure a previously rejected step never stalls subsequent queued saves
        })
        .then(async () => {
          try {
            let latestUpdatedAt: string | null = null;

            if (batch.kind === 'move') {
              const res = await fetch('/api/finance/calendar', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
                body: JSON.stringify({
                  studioId: batch.studioSlug,
                  sourcePeriodKey: batch.sourcePeriodKey,
                  targetPeriodKey: batch.targetPeriodKey,
                  item: batch.item,
                }),
              });
              const json = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                error?: string;
                updatedAt?: string;
              };
              if (!res.ok || !json.ok) {
                throw new Error(
                  json.error ||
                    `Gagal memindahkan jadwal Kalender Pembayaran (HTTP ${res.status}).`
                );
              }
              if (json.updatedAt) {
                latestUpdatedAt = json.updatedAt;
              }
            } else {
              for (const entry of batch.entries) {
                const res = await fetch('/api/finance/calendar', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  cache: 'no-store',
                  body: JSON.stringify({
                    periodKey: entry.periodKey,
                    studioId: batch.studioSlug,
                    items: entry.items,
                  }),
                });
                const json = (await res.json().catch(() => ({}))) as {
                  ok?: boolean;
                  error?: string;
                  updatedAt?: string;
                };
                if (!res.ok || !json.ok) {
                  throw new Error(
                    json.error ||
                      `Gagal menyimpan Kalender Pembayaran (HTTP ${res.status}).`
                  );
                }
                if (json.updatedAt) {
                  latestUpdatedAt = json.updatedAt;
                }
              }
            }

            if (saveSeqRef.current === seq) {
              invalidateClientFetchCache('/api/finance/calendar');
              pendingRetryRef.current = null;
              setLastSavedWib(formatWibHHmm(latestUpdatedAt));
              setSaveStatus('saved');
              setSaveError(null);
            }
          } catch (err: unknown) {
            if (saveSeqRef.current === seq) {
              if (rollbackPayments) {
                paymentsRef.current = rollbackPayments;
                setPayments(rollbackPayments);
              }
              setSaveStatus('error');
              setSaveError(
                err instanceof Error
                  ? err.message
                  : 'Gagal menyimpan Kalender Pembayaran ke database.'
              );
            }
          }
        });

      persistQueueRef.current = nextPromise;
      return nextPromise;
    },
    []
  );

  const persistPaymentsForPeriods = useCallback(
    (
      nextPayments: ScheduledPaymentItem[],
      affectedPeriodKeys: string[],
      rollbackPayments?: ScheduledPaymentItem[]
    ): Promise<void> => {
      if (!canonicalStudioSlug) return Promise.resolve();
      const uniquePeriods = Array.from(
        new Set(
          affectedPeriodKeys.filter((pk) => /^\d{4}-(0[1-9]|1[0-2])$/.test(pk))
        )
      );
      if (uniquePeriods.length === 0) return Promise.resolve();

      const entries = uniquePeriods.map((pk) => ({
        periodKey: pk,
        items: nextPayments.filter((item) => item.date.startsWith(`${pk}-`)),
      }));

      return executePersistBatch(
        {
          kind: 'put',
          studioSlug: canonicalStudioSlug,
          entries,
        },
        rollbackPayments
      );
    },
    [canonicalStudioSlug, executePersistBatch]
  );

  const handleRetrySave = useCallback(() => {
    void runCalendarMutationLocked(async () => {
      if (pendingRetryRef.current) {
        await executePersistBatch(pendingRetryRef.current);
        return;
      }
      setReloadNonce((n) => n + 1);
    });
  }, [executePersistBatch, runCalendarMutationLocked]);

  const paymentsByDate = useMemo(() => {
    const map = new Map<string, ScheduledPaymentItem[]>();
    for (const payment of payments) {
      const existing = map.get(payment.date);
      if (existing) {
        existing.push(payment);
      } else {
        map.set(payment.date, [payment]);
      }
    }
    return map;
  }, [payments]);

  const urgentPayments = useMemo(() => {
    return payments
      .map((item) => ({
        item,
        diffDays: diffDaysBetweenKeys(item.date, todayKey),
      }))
      .filter(
        ({ item, diffDays }) =>
          item.status === 'Pending' && diffDays >= 0 && diffDays <= 3
      )
      .sort((a, b) => a.diffDays - b.diffDays);
  }, [payments, todayKey]);

  const urgentTotal = urgentPayments.reduce(
    (sum, entry) => sum + entry.item.amount,
    0
  );

  const monthStats = useMemo(() => {
    const prefix = `${currentPeriodKey}-`;
    let pending = 0;
    let paid = 0;
    let count = 0;
    for (const p of payments) {
      if (p.date.startsWith(prefix)) {
        count += 1;
        if (p.status === 'Paid') paid += p.amount;
        else pending += p.amount;
      }
    }
    return { pending, paid, count };
  }, [payments, currentPeriodKey]);

  const monthlyCells = useMemo(
    () => buildMonthGrid(year, monthIndex),
    [year, monthIndex]
  );

  function handlePrevMonth() {
    if (monthIndex === 0) {
      setYear((y) => y - 1);
      setMonthIndex(11);
    } else {
      setMonthIndex((m) => m - 1);
    }
  }

  function handleNextMonth() {
    if (monthIndex === 11) {
      setYear((y) => y + 1);
      setMonthIndex(0);
    } else {
      setMonthIndex((m) => m + 1);
    }
  }

  function openDateModal(dateKey: string) {
    setSelectedDate(dateKey);
    setEditingItemId(null);
    setTitleInput('');
    setCategoryInput('Freelance');
    setAmountInput('');
    setStatusInput('Pending');
  }

  function startInlineEdit(item: ScheduledPaymentItem) {
    if (isReadOnlyLocked) return;
    setEditingItemId(item.id);
    setEditTitleDraft(item.title);
    setEditCategoryDraft(item.category);
    setEditAmountDraft(String(item.amount));
    setEditDateDraft(item.date);
  }

  function commitInlineEdit(item: ScheduledPaymentItem) {
    if (isReadOnlyLocked || editingItemId !== item.id) return;
    const cleanTitle = editTitleDraft.trim();
    const numericAmount = Number(editAmountDraft);
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(editDateDraft)
      ? editDateDraft
      : item.date;

    if (!cleanTitle || !Number.isFinite(numericAmount) || numericAmount < 0) {
      setEditingItemId(null);
      return;
    }

    const oldPeriod = item.date.slice(0, 7);
    const newPeriod = cleanDate.slice(0, 7);
    const changed =
      cleanTitle !== item.title ||
      editCategoryDraft !== item.category ||
      Math.round(numericAmount) !== item.amount ||
      cleanDate !== item.date;

    setEditingItemId(null);
    if (!changed) return;

    const currentList = paymentsRef.current;
    const updatedItem: ScheduledPaymentItem = {
      ...item,
      title: cleanTitle,
      category: editCategoryDraft,
      amount: Math.max(0, Math.round(numericAmount)),
      date: cleanDate,
    };
    const updatedList = currentList.map((p) =>
      p.id === item.id ? updatedItem : p
    );

    if (oldPeriod !== newPeriod) {
      const visibleNext =
        viewMode === 'monthly'
          ? updatedList.filter((p) => p.date.startsWith(`${currentPeriodKey}-`))
          : updatedList.filter((p) => p.date.startsWith(`${year}-`));
      paymentsRef.current = visibleNext;
      setPayments(visibleNext);

      if (canonicalStudioSlug) {
        void runCalendarMutationLocked(() =>
          executePersistBatch(
            {
              kind: 'move',
              studioSlug: canonicalStudioSlug,
              sourcePeriodKey: oldPeriod,
              targetPeriodKey: newPeriod,
              item: updatedItem,
            },
            currentList
          )
        );
      }
      return;
    }

    paymentsRef.current = updatedList;
    setPayments(updatedList);
    void runCalendarMutationLocked(() =>
      persistPaymentsForPeriods(updatedList, [newPeriod], currentList)
    );
  }

  function handleAddPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDate || isReadOnlyLocked) return;
    const cleanTitle = titleInput.trim();
    const numericAmount = Number(amountInput);
    if (!cleanTitle || !Number.isFinite(numericAmount) || numericAmount < 0) return;

    const newItem: ScheduledPaymentItem = {
      id: `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      date: selectedDate,
      title: cleanTitle,
      category: categoryInput,
      amount: Math.max(0, Math.round(numericAmount)),
      status: statusInput,
    };

    const targetPeriodKey = selectedDate.slice(0, 7);
    void runCalendarMutationLocked(async () => {
      const currentList = paymentsRef.current;
      const nextPayments = [...currentList, newItem];
      paymentsRef.current = nextPayments;
      setPayments(nextPayments);
      setTitleInput('');
      setAmountInput('');
      setStatusInput('Pending');
      await persistPaymentsForPeriods(nextPayments, [targetPeriodKey], currentList);
    });
  }

  function handleTogglePaymentStatus(paymentId: string) {
    if (isReadOnlyLocked) return;
    void runCalendarMutationLocked(async () => {
      const currentList = paymentsRef.current;
      const target = currentList.find((item) => item.id === paymentId);
      if (!target) return;

      const nextPayments = currentList.map((item) =>
        item.id === paymentId
          ? {
              ...item,
              status: (item.status === 'Pending' ? 'Paid' : 'Pending') as PaymentStatus,
            }
          : item
      );
      paymentsRef.current = nextPayments;
      setPayments(nextPayments);
      await persistPaymentsForPeriods(
        nextPayments,
        [target.date.slice(0, 7)],
        currentList
      );
    });
  }

  function handleDeletePayment(paymentId: string) {
    if (isReadOnlyLocked) return;
    void runCalendarMutationLocked(async () => {
      const currentList = paymentsRef.current;
      const target = currentList.find((item) => item.id === paymentId);
      if (!target) return;

      const nextPayments = currentList.filter((item) => item.id !== paymentId);
      paymentsRef.current = nextPayments;
      setPayments(nextPayments);
      if (editingItemId === paymentId) {
        setEditingItemId(null);
      }
      await persistPaymentsForPeriods(
        nextPayments,
        [target.date.slice(0, 7)],
        currentList
      );
    });
  }

  const selectedDayPayments = selectedDate
    ? paymentsByDate.get(selectedDate) ?? []
    : [];

  const activeMonthPayments = useMemo(() => {
    const prefix = `${currentPeriodKey}-`;
    return payments
      .filter((p) => p.date.startsWith(prefix))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [payments, currentPeriodKey]);

  const sidebarItems = useMemo(
    () => paymentsByDate.get(focusedDateKey) ?? [],
    [paymentsByDate, focusedDateKey]
  );

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] p-8 flex items-center justify-center">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat Kalender Pembayaran...
        </span>
      </div>
    );
  }

  return (
    <div className="pb-10 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto px-0 py-3 md:px-5 md:py-4 space-y-3.5">
        {/* ================= CLEAN HEADER ================= */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              Kalender Pembayaran
            </h1>
            <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {studioId}
            </span>

            {/* Honest Inline Persistence Status Pill */}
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
            {isReadOnlyLocked && (
              <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-semibold">
                🔒 Periode Terkunci (Read-Only)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 text-xs tabular-nums">
              <span className="glass-pill text-zinc-600 dark:text-zinc-300">
                Pending:{' '}
                <strong className="text-zinc-900 dark:text-white ml-1">
                  {formatIDR(monthStats.pending)}
                </strong>
              </span>
              <span className="rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] px-3 py-1 font-medium">
                Paid:{' '}
                <strong className="ml-1">{formatIDR(monthStats.paid)}</strong>
              </span>
            </div>

            <GlobalCommandSearchTrigger
              activeStudioId={studioId}
              allowedStudioIdsOverride={calendarAllowedStudioIds}
              onSelectStudio={handleSelectCalendarStudio}
              allowStudioSwitch={calendarAllowedStudioIds.length > 1}
              showMonthSelector={false}
              periodMode={viewMode}
              periodModeOptions={[
                { value: 'monthly', label: 'Bulanan' },
                { value: 'annual', label: `Tahunan (${year})` },
              ]}
              onPeriodModeChange={(m) => setViewMode(m as ViewMode)}
              periodLabel={
                viewMode === 'annual'
                  ? `Tahunan ${year}`
                  : `${MONTH_NAMES[monthIndex]} ${year}`
              }
              customActions={
                <div className="flex items-center gap-1.5 w-full">
                  <button
                    type="button"
                    onClick={() => setYear((y) => y - 1)}
                    className="rounded-full bg-white/[0.06] hover:bg-white/[0.14] px-3 py-1 text-[11px] font-medium text-zinc-200"
                  >
                    &larr; {year - 1}
                  </button>
                  <span className="px-2 text-xs font-bold tabular-nums text-white">
                    {year}
                  </span>
                  <button
                    type="button"
                    onClick={() => setYear((y) => y + 1)}
                    className="rounded-full bg-white/[0.06] hover:bg-white/[0.14] px-3 py-1 text-[11px] font-medium text-zinc-200"
                  >
                    {year + 1} &rarr;
                  </button>
                </div>
              }
            />
          </div>
        </header>

        {/* Visible Red Error Alert Banner with Retry Button */}
        {saveError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-rose-700 dark:text-rose-200">
              <strong className="font-semibold">
                Sinkronisasi Kalender Pembayaran Gagal:
              </strong>{' '}
              {saveError}
            </div>
            <button
              type="button"
              disabled={isMutatingCalendar}
              onClick={handleRetrySave}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0 disabled:opacity-50"
            >
              Coba Simpan Ulang
            </button>
          </div>
        )}

        {/* H-3 Due Reminder Strip (Compact) */}
        {urgentPayments.length > 0 ? (
          <div className="glass-card border-[#D4B499]/40 bg-[#D4B499]/12 px-4 py-2.5 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2.5 text-xs">
              <span className="rounded-full bg-[#D4B499] text-white px-2.5 py-0.5 text-[10.5px] font-semibold">
                Jatuh Tempo &le; 3 Hari
              </span>
              <span className="tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">
                {urgentPayments.length} Tagihan &middot; {formatIDR(urgentTotal)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {urgentPayments.map(({ item, diffDays }) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setFocusedDateKey(item.date);
                    openDateModal(item.date);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/80 dark:border-white/15 bg-white/80 dark:bg-[#161419] px-2.5 py-0.5 text-left transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100"
                >
                  <span className="rounded-full bg-[#D4B499]/18 text-[#967052] dark:text-[#D4B499] px-1.5 py-0.2 text-[10px] font-bold tabular-nums">
                    {diffDays === 0 ? 'Hari Ini' : `H+${diffDays}`}
                  </span>
                  <span className="max-w-[150px] truncate text-[11px] font-medium">
                    {item.title}
                  </span>
                  <span className="text-[11px] font-semibold tabular-nums">
                    {formatIDR(item.amount)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="glass-card px-4 py-2">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Tidak ada tagihan jatuh tempo hari ini hingga H+3 ({formatDateHeading(todayKey)}) untuk {studioId}.
            </p>
          </div>
        )}

        {/* Month Navigation Strip (Compact) */}
        <div className="glass-card flex flex-wrap items-center justify-between gap-2.5 px-4 py-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Bulan sebelumnya"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] text-zinc-800 dark:text-zinc-200 transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100"
            >
              &lsaquo;
            </button>
            <h2 className="min-w-[140px] text-center text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {viewMode === 'monthly'
                ? `${MONTH_NAMES[monthIndex]} ${year}`
                : `Ikhtisar Tahunan ${year}`}
            </h2>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Bulan berikutnya"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] text-zinc-800 dark:text-zinc-200 transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100"
            >
              &rsaquo;
            </button>
          </div>

          <div className="flex gap-1 overflow-x-auto py-0.5">
            {MONTH_SHORT.map((label, idx) => {
              const isSelected = monthIndex === idx && viewMode === 'monthly';
              const prefix = `${year}-${String(idx + 1).padStart(2, '0')}-`;
              const hasPending = payments.some(
                (p) => p.date.startsWith(prefix) && p.status === 'Pending'
              );
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setMonthIndex(idx);
                    if (viewMode === 'annual') setViewMode('monthly');
                  }}
                  className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                    isSelected
                      ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 font-semibold'
                      : 'bg-white/60 dark:bg-zinc-800/60 text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-700'
                  }`}
                >
                  <span>{label}</span>
                  {hasPending && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-[#7CA982]' : 'bg-[#D4B499]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Calendar Body — Compact 1-Screen Desktop Layout */}
        {viewMode === 'monthly' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* LEFT 8 COLS: Compact Monthly Calendar Grid */}
            <section className="lg:col-span-8 glass-card overflow-hidden flex flex-col">
              {/* Compact Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-4 py-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#845E7D]" /> Freelance
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-zinc-900 dark:bg-zinc-100" />{' '}
                    Subscription
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#7CA982]" /> Operasional
                  </span>
                </div>
                <span className="tabular-nums text-zinc-700 dark:text-zinc-200 font-semibold">
                  {saveStatus === 'loading'
                    ? 'Memuat jadwal...'
                    : `${monthStats.count} jadwal · ${MONTH_NAMES[monthIndex]}`}
                </span>
              </div>

              <div className="w-full overflow-x-auto sw-table-scroll flex-1">
                <div className="grid min-w-[540px] grid-cols-7 divide-x divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {WEEKDAYS_MON.map((day) => (
                    <div
                      key={day}
                      className="bg-white/60 dark:bg-[#1C1920] py-1.5 text-center text-[10.5px] font-semibold uppercase text-zinc-500 dark:text-zinc-400"
                    >
                      {day}
                    </div>
                  ))}

                  {monthlyCells.map((day, index) => {
                    if (day === null) {
                      return (
                        <div
                          key={`empty-${index}`}
                          className="min-h-[68px] lg:min-h-[76px] bg-zinc-900/[0.02] dark:bg-white/[0.02]"
                        />
                      );
                    }

                    const dateKey = toDateKey(year, monthIndex, day);
                    const dayItems = paymentsByDate.get(dateKey) ?? [];
                    const isToday = dateKey === todayKey;
                    const isFocused = dateKey === focusedDateKey;
                    const diff = diffDaysBetweenKeys(dateKey, todayKey);
                    const hasUrgent =
                      diff >= 0 &&
                      diff <= 3 &&
                      dayItems.some((item) => item.status === 'Pending');

                    return (
                      <button
                        key={dateKey}
                        type="button"
                        onClick={() => setFocusedDateKey(dateKey)}
                        onDoubleClick={() => openDateModal(dateKey)}
                        className={`group flex min-h-[68px] lg:min-h-[76px] flex-col justify-between p-1.5 text-left transition-colors ${
                          isFocused
                            ? 'bg-[#845E7D]/[0.12] dark:bg-[#845E7D]/[0.20] ring-1 ring-inset ring-[#845E7D]/50'
                            : hasUrgent
                              ? 'bg-[#D4B499]/10 hover:bg-[#D4B499]/15'
                              : isToday
                                ? 'bg-zinc-900/5 dark:bg-white/5 hover:bg-white/80 dark:hover:bg-white/10'
                                : 'hover:bg-white/60 dark:hover:bg-white/5'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span
                            className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] tabular-nums ${
                              isToday
                                ? 'bg-[#845E7D] font-bold text-white'
                                : 'text-zinc-800 dark:text-zinc-200 font-medium'
                            }`}
                          >
                            {day}
                          </span>

                          {dayItems.length > 0 && (
                            <div className="flex items-center gap-0.5">
                              {dayItems.slice(0, 3).map((item) => (
                                <span
                                  key={item.id}
                                  title={`${item.title} (${item.status})`}
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    item.status === 'Paid'
                                      ? 'bg-[#7CA982]'
                                      : CATEGORY_DOT_STYLES[item.category]
                                  }`}
                                />
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="mt-1 space-y-0.5">
                          {dayItems.slice(0, 2).map((item) => (
                            <div
                              key={item.id}
                              className={`truncate rounded px-1 py-0.2 text-[9.5px] font-medium leading-tight ${
                                item.status === 'Paid'
                                  ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] line-through'
                                  : 'bg-[#845E7D] text-white'
                              }`}
                            >
                              {item.title}
                            </div>
                          ))}
                          {dayItems.length > 2 && (
                            <p className="px-0.5 text-[9px] tabular-nums text-zinc-500 dark:text-zinc-400 leading-none">
                              +{dayItems.length - 2} lagi
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* RIGHT 4 COLS: Payment Detail Sidebar (Synced to Selected Date) */}
            <aside className="lg:col-span-4 glass-card p-4 flex flex-col justify-between gap-3.5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
                  <div className="min-w-0">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#845E7D] dark:text-[#C8A2C0] block">
                      Detail Jadwal Tanggal
                    </span>
                    <h3 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                      {formatDateHeading(focusedDateKey)}
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={isReadOnlyLocked}
                    onClick={() => openDateModal(focusedDateKey)}
                    className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1 text-[11px] font-semibold shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    + Jadwal
                  </button>
                </div>

                {/* Selected Date Payments */}
                <div className="space-y-2 max-h-[210px] overflow-y-auto pr-0.5">
                  {saveStatus === 'loading' ? (
                    <div className="rounded-xl border border-dashed border-zinc-200 dark:border-white/10 p-4 text-center text-xs text-zinc-400">
                      Memuat jadwal pembayaran dari server...
                    </div>
                  ) : sidebarItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-200 dark:border-white/10 p-3.5 text-center text-xs text-zinc-500 dark:text-zinc-400">
                      Tidak ada jadwal pembayaran di tanggal ini. Klik{' '}
                      <strong>+ Jadwal</strong> untuk menambah.
                    </div>
                  ) : (
                    sidebarItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/75 dark:bg-white/[0.03] p-2.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => openDateModal(item.date)}
                          className="min-w-0 text-left flex-1"
                        >
                          <p
                            className={`text-xs font-semibold truncate ${
                              item.status === 'Paid'
                                ? 'line-through text-zinc-400'
                                : 'text-zinc-900 dark:text-white'
                            }`}
                          >
                            {item.title}
                          </p>
                          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                            {item.category} · {formatIDR(item.amount)}
                          </p>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isReadOnlyLocked}
                            onClick={() => handleTogglePaymentStatus(item.id)}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                              item.status === 'Paid'
                                ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                : 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499]'
                            }`}
                          >
                            {item.status}
                          </button>
                          {!isReadOnlyLocked && (
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(item.id)}
                              aria-label={`Hapus ${item.title}`}
                              className="text-zinc-400 hover:text-rose-500 text-xs px-1"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Upcoming Month Payments List */}
                <div className="space-y-2 pt-2 border-t border-zinc-200/60 dark:border-white/[0.06]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                      Ringkasan {MONTH_NAMES[monthIndex]}
                    </span>
                    <span className="tabular-nums text-zinc-400">
                      {activeMonthPayments.length} item
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-0.5">
                    {activeMonthPayments.length === 0 ? (
                      <p className="text-[11px] text-zinc-400 py-1">
                        Belum ada jadwal tersimpan untuk {MONTH_NAMES[monthIndex]} {year}.
                      </p>
                    ) : (
                      activeMonthPayments.slice(0, 8).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setFocusedDateKey(item.date)}
                          onDoubleClick={() => openDateModal(item.date)}
                          className={`w-full text-left rounded-lg px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 transition-colors ${
                            item.date === focusedDateKey
                              ? 'bg-[#845E7D]/15 text-zinc-900 dark:text-white'
                              : 'hover:bg-zinc-100/80 dark:hover:bg-white/[0.04] text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          <span className="truncate flex items-center gap-1.5 min-w-0">
                            <span
                              className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                                item.status === 'Paid'
                                  ? 'bg-[#7CA982]'
                                  : CATEGORY_DOT_STYLES[item.category]
                              }`}
                            />
                            <span className="tabular-nums text-[10px] text-zinc-400 shrink-0">
                              {item.date.slice(8)} {MONTH_SHORT[monthIndex]}
                            </span>
                            <span className="truncate font-medium">
                              {item.title}
                            </span>
                          </span>
                          <span className="font-semibold tabular-nums shrink-0">
                            {formatIDR(item.amount)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Bottom Compact Summary Strip */}
              <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-zinc-200/60 dark:border-white/[0.06] text-xs">
                <div className="rounded-xl bg-zinc-100/80 dark:bg-white/[0.04] px-3 py-2">
                  <span className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400 block">
                    Pending
                  </span>
                  <span className="font-bold tabular-nums text-zinc-900 dark:text-white">
                    {formatIDR(monthStats.pending)}
                  </span>
                </div>
                <div className="rounded-xl bg-[#5E9E7E]/15 px-3 py-2">
                  <span className="text-[10px] uppercase tracking-wider text-[#4E7A56] dark:text-[#7CA982] block">
                    Paid
                  </span>
                  <span className="font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                    {formatIDR(monthStats.paid)}
                  </span>
                </div>
              </div>
            </aside>
          </div>
        ) : (
          /* Annual 12-Month Grid */
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {MONTH_NAMES.map((mName, mIdx) => {
              const cells = buildMonthGrid(year, mIdx);
              const prefix = `${year}-${String(mIdx + 1).padStart(2, '0')}-`;
              const monthItems = payments.filter((p) => p.date.startsWith(prefix));
              const monthTotal = monthItems.reduce(
                (sum, item) => sum + item.amount,
                0
              );

              return (
                <div key={mName} className="glass-card p-5">
                  <div className="mb-3 flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMonthIndex(mIdx);
                        setViewMode('monthly');
                      }}
                      className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 transition-colors hover:opacity-75"
                    >
                      {mName} {year}
                    </button>
                    <span className="text-xs tabular-nums text-zinc-600 dark:text-zinc-300 font-semibold">
                      {monthItems.length > 0 ? formatIDR(monthTotal) : '0 jadwal'}
                    </span>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center">
                    {WEEKDAYS_SHORT.map((wd, wdIdx) => (
                      <span
                        key={`${mName}-wd-${wdIdx}`}
                        className="pb-1 text-[10px] text-zinc-400"
                      >
                        {wd}
                      </span>
                    ))}
                    {cells.map((day, idx) => {
                      if (day === null) {
                        return <span key={`${mName}-e-${idx}`} className="h-7" />;
                      }
                      const key = toDateKey(year, mIdx, day);
                      const items = paymentsByDate.get(key) ?? [];
                      const isToday = key === todayKey;

                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => openDateModal(key)}
                          className={`relative flex h-7 items-center justify-center rounded-full text-[11px] tabular-nums transition-colors ${
                            isToday
                              ? 'bg-[#845E7D] font-bold text-white dark:text-zinc-100'
                              : items.length > 0
                                ? 'bg-zinc-900/10 dark:bg-white/15 text-zinc-900 dark:text-white font-semibold hover:bg-[#845E7D] hover:text-white'
                                : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10'
                          }`}
                        >
                          {day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>

      {/* Interactive Modal for Date Scheduling & Inline Editing */}
      {selectedDate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 p-4 backdrop-blur-md"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-modal-title"
            className="sw-modal-surface w-full max-w-lg rounded-2xl border p-6"
          >
            <div className="flex items-start justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-4">
              <div>
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {studioId} · {selectedDate}
                </span>
                <h3
                  id="payment-modal-title"
                  className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  {formatDateHeading(selectedDate)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(null);
                  setEditingItemId(null);
                }}
                aria-label="Tutup modal"
                className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white"
              >
                &times;
              </button>
            </div>

            {/* Existing Payments for Selected Date (Supports Inline Edit + Status Toggle + Delete) */}
            <div className="mt-4 max-h-64 space-y-2 overflow-y-auto pr-1">
              {selectedDayPayments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-300 dark:border-white/15 bg-white/50 dark:bg-zinc-800/40 py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Belum ada jadwal pembayaran pada tanggal ini.
                </p>
              ) : (
                selectedDayPayments.map((item) => {
                  const isEditing = editingItemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-zinc-800/60 p-3"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editTitleDraft}
                            onChange={(e) => setEditTitleDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitInlineEdit(item);
                              } else if (e.key === 'Escape') {
                                setEditingItemId(null);
                              }
                            }}
                            className={INPUT_CLASS}
                            placeholder="Judul tagihan"
                            autoFocus
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={editCategoryDraft}
                              onChange={(e) =>
                                setEditCategoryDraft(
                                  e.target.value as PaymentCategory
                                )
                              }
                              className={INPUT_CLASS}
                            >
                              {CATEGORY_OPTIONS.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              min={0}
                              step={1000}
                              value={editAmountDraft}
                              onChange={(e) => setEditAmountDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitInlineEdit(item);
                                }
                              }}
                              className={`${INPUT_CLASS} tabular-nums`}
                            />
                            <input
                              type="date"
                              value={editDateDraft}
                              onChange={(e) => setEditDateDraft(e.target.value)}
                              className={INPUT_CLASS}
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingItemId(null)}
                              className="rounded-full px-2.5 py-1 text-[11px] font-medium text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-white/10"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isReadOnlyLocked || isMutatingCalendar}
                              onClick={() => commitInlineEdit(item)}
                              className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Simpan Perubahan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                  CATEGORY_BADGE_STYLES[item.category]
                                }`}
                              >
                                {item.category}
                              </span>
                              <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                                {item.title}
                              </span>
                            </div>
                            <p className="mt-1 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                              {formatIDR(item.amount)}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isReadOnlyLocked && (
                              <button
                                type="button"
                                disabled={isMutatingCalendar}
                                onClick={() => startInlineEdit(item)}
                                className="rounded-full border border-zinc-200/80 dark:border-white/10 px-2.5 py-1 text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50 disabled:opacity-45"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isReadOnlyLocked || isMutatingCalendar}
                              onClick={() => handleTogglePaymentStatus(item.id)}
                              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                                item.status === 'Paid'
                                  ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                                  : 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499]'
                              }`}
                            >
                              {item.status === 'Paid' ? 'Paid ✓' : 'Pending'}
                            </button>
                            {!isReadOnlyLocked && (
                              <button
                                type="button"
                                disabled={isMutatingCalendar}
                                onClick={() => handleDeletePayment(item.id)}
                                aria-label={`Hapus ${item.title}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-red-500/15 hover:text-red-500 disabled:opacity-45"
                              >
                                &times;
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Add New Payment Schedule Form */}
            {!isReadOnlyLocked && (
              <form
                onSubmit={handleAddPayment}
                className="mt-5 space-y-3 border-t border-zinc-200/60 dark:border-white/[0.06] pt-4"
              >
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Tambah Jadwal Baru
                </p>

                <div>
                  <label
                    htmlFor="payment-title"
                    className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Judul Tagihan
                  </label>
                  <input
                    id="payment-title"
                    type="text"
                    required
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="Contoh: Pembayaran Key Animator Scene 12"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="payment-category"
                      className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      Kategori
                    </label>
                    <select
                      id="payment-category"
                      value={categoryInput}
                      onChange={(e) =>
                        setCategoryInput(e.target.value as PaymentCategory)
                      }
                      className={INPUT_CLASS}
                    >
                      {CATEGORY_OPTIONS.map((cat) => (
                        <option
                          key={cat}
                          value={cat}
                          className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
                        >
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="payment-amount"
                      className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      Nominal IDR
                    </label>
                    <input
                      id="payment-amount"
                      type="number"
                      min={0}
                      step={1000}
                      required
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="1500000"
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="payment-status"
                      className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      Status
                    </label>
                    <select
                      id="payment-status"
                      value={statusInput}
                      onChange={(e) =>
                        setStatusInput(e.target.value as PaymentStatus)
                      }
                      className={INPUT_CLASS}
                    >
                      <option
                        value="Pending"
                        className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
                      >
                        Pending
                      </option>
                      <option
                        value="Paid"
                        className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
                      >
                        Paid
                      </option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(null);
                      setEditingItemId(null);
                    }}
                    className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    disabled={isReadOnlyLocked || isMutatingCalendar}
                    className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    {isMutatingCalendar ? 'Menyimpan...' : 'Simpan Jadwal'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
