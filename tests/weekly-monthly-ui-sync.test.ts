import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getWeeklyAdminNotesForWeek,
  parseWeeklyAdminNotesMap,
  setWeeklyAdminNotesForWeek,
  type Last7DaysActivity,
} from '@/lib/workspace-store';
import { buildWeeklyAccountMetaPayload } from '@/lib/persistence-meta';
import {
  buildStudioAccountBreakdownDeckData,
  type StudioDeckInboxEntryInput,
  type StudioDeckOrderEntryInput,
} from '@/lib/studio-report-deck-data';
import {
  computeMonthlyAccountActivityFromDaily,
  computeWeeklyAccountActivityFromDaily,
} from '@/lib/weekly-daily-sync';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Weekly & Monthly UI + PDF Sync Overhaul', () => {
  const fxRate = 17000;

  const sampleAccount = {
    id: 'mikeru',
    name: 'Mikeru / Admin',
    adminName: 'Rara',
    platform: 'VGen',
    w1: 0,
    w2: 0,
    w3: 0,
    w4: 0,
    last7Days: {
      newChatCount: 99,
      newChatNotes: 'legacy manual note should be ignored by daily sync',
      newOrderCount: 99,
      newOrderItems: ['legacy'],
      newPaymentCount: 99,
      newPaymentItems: ['legacy'],
      completedCount: 99,
      completedEarnUsd: 999,
      completedTipUsd: 99,
      adminNotes: ['[W1] Follow up Chibi W1', '[W4] Closing rigging W4'],
    },
  };

  const sampleInboxes: StudioDeckInboxEntryInput[] = [
    // W1 inboxes
    {
      id: 'inb-w1-1',
      accountId: 'mikeru',
      week: 1,
      date: '2026-12-02',
      clientName: 'Alice',
      product: 'Chibi',
      status: 'Place Order',
      agreedValueUSD: 60,
      realValueUSD: 54,
      paymentMethod: 'VGen Payments',
    },
    {
      id: 'inb-w1-2',
      accountId: 'mikeru',
      week: 1,
      date: '2026-12-03',
      clientName: 'Bob',
      product: 'chibi',
      status: 'Ongoing',
      agreedValueUSD: 0,
      realValueUSD: 0,
      paymentMethod: 'VGen Payments',
    },
    // W4 inboxes
    {
      id: 'inb-w4-1',
      accountId: 'mikeru',
      week: 4,
      date: '2026-12-23',
      clientName: 'Charlie',
      product: 'L2D Rig',
      status: 'Place Order',
      agreedValueUSD: 200,
      realValueUSD: 180,
      paymentMethod: 'VGen Payments',
    },
    {
      id: 'inb-w4-2',
      accountId: 'mikeru',
      week: 4,
      date: '2026-12-24',
      clientName: 'Dana',
      product: 'Banner',
      status: 'Partial',
      agreedValueUSD: 100,
      realValueUSD: 90,
      paymentMethod: 'PayPal',
    },
    {
      id: 'inb-w4-3',
      accountId: 'mikeru',
      week: 4,
      date: '2026-12-25',
      clientName: 'Evan',
      product: 'l2d rig',
      status: 'Ghosting',
      agreedValueUSD: 0,
      realValueUSD: 0,
      paymentMethod: 'VGen Payments',
    },
  ];

  const sampleOrders: StudioDeckOrderEntryInput[] = [
    // W1 completed order
    {
      id: 'ord-w1-1',
      accountId: 'mikeru',
      week: 1,
      orderInDate: '2026-12-02',
      doneDate: '2026-12-05',
      clientName: 'Alice',
      product: 'Chibi',
      status: 'Done',
      isDone: true,
      agreedValueUSD: 60,
      realValueUSD: 54,
      boostTipUSD: 5,
      paymentMethod: 'VGen Payments',
    },
    // W4 completed order + active WIP partial order + active Revision order
    {
      id: 'ord-w4-1',
      accountId: 'mikeru',
      week: 4,
      orderInDate: '2026-12-22',
      doneDate: '2026-12-26',
      clientName: 'Charlie',
      product: 'L2D Rig',
      status: 'Done',
      isDone: true,
      agreedValueUSD: 200,
      realValueUSD: 180,
      boostTipUSD: 20,
      paymentMethod: 'VGen Payments',
    },
    {
      id: 'ord-w4-2',
      accountId: 'mikeru',
      week: 4,
      orderInDate: '2026-12-24',
      clientName: 'Dana',
      product: 'Banner',
      status: 'WIP',
      isDone: false,
      agreedValueUSD: 100,
      realValueUSD: 90,
      partialUSD: 45,
      boostTipUSD: 0,
      paymentMethod: 'PayPal',
    },
    {
      id: 'ord-w4-3',
      accountId: 'mikeru',
      week: 4,
      orderInDate: '2026-12-26',
      clientName: 'Fay',
      product: 'Emote Pack',
      status: 'Revision',
      isDone: false,
      agreedValueUSD: 50,
      realValueUSD: 45,
      partialUSD: 0,
      boostTipUSD: 0,
      paymentMethod: 'VGen Payments',
    },
  ];

  it('1. Weekly PDF deck data matches computeWeeklyAccountActivityFromDaily 100% for selectedWeek=4', () => {
    const syncW4 = computeWeeklyAccountActivityFromDaily(
      { id: sampleAccount.id, name: sampleAccount.name, platform: sampleAccount.platform },
      sampleInboxes,
      sampleOrders,
      'W4',
      fxRate
    );

    const deck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      activeMonth: 'Desember 2026',
      selectedWeek: 4,
      aggregationScope: 'week',
      fxRate,
      accounts: [sampleAccount],
      inboxEntries: sampleInboxes,
      orderEntries: sampleOrders,
    });

    const spotlight = deck.accountSpotlights[0]!;
    expect(spotlight.last7Days.newChatCount).toBe(syncW4.newChat.count);
    expect(spotlight.last7Days.newChatItems).toEqual(syncW4.newChat.items);
    expect(spotlight.last7Days.newOrderCount).toBe(syncW4.newOrder.count);
    expect(spotlight.last7Days.newOrderItems).toEqual(syncW4.newOrder.items);
    expect(spotlight.last7Days.newPaymentCount).toBe(syncW4.newPayment.count);
    expect(spotlight.last7Days.newPaymentTotalUsd).toBe(syncW4.newPayment.totalUsd);
    expect(spotlight.last7Days.newPaymentItems).toEqual(syncW4.newPayment.items);
    expect(spotlight.last7Days.completedCount).toBe(syncW4.completed.count);
    expect(spotlight.last7Days.completedEarnUsd).toBe(syncW4.completed.earnUsd);
    expect(spotlight.last7Days.completedTipUsd).toBe(syncW4.completed.tipUsd);

    expect(spotlight.orderCounts.inProgressCount).toBe(syncW4.ordersDetail.inProgress);
    expect(spotlight.orderCounts.inRevisionCount).toBe(syncW4.ordersDetail.inRevision);
    expect(spotlight.orderCounts.waitlistCount).toBe(syncW4.ordersDetail.waitlist);
    expect(spotlight.orderCounts.deliveredCount).toBe(syncW4.ordersDetail.delivered);
    expect(spotlight.activeOrdersByProduct).toEqual(syncW4.activeOrderSlots.items);
    expect(spotlight.financial.potentialQueueUsd).toBe(syncW4.potentialQueueUsd);
    expect(spotlight.financial.queueCount).toBe(syncW4.queueCount);
    expect(spotlight.financial.activeWeekUsd).toBe(syncW4.realEarnUsd);
    expect(spotlight.last7Days.adminNotes).toEqual(['Closing rigging W4']);
  });

  it('2. Monthly PDF deck data matches computeMonthlyAccountActivityFromDaily across W1+W2+W3+W4', () => {
    const syncMonth = computeMonthlyAccountActivityFromDaily(
      { id: sampleAccount.id, name: sampleAccount.name, platform: sampleAccount.platform },
      sampleInboxes,
      sampleOrders,
      fxRate
    );

    const deck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      activeMonth: 'Desember 2026',
      selectedWeek: 4,
      aggregationScope: 'month',
      fxRate,
      accounts: [sampleAccount],
      inboxEntries: sampleInboxes,
      orderEntries: sampleOrders,
    });

    const spotlight = deck.accountSpotlights[0]!;
    expect(spotlight.last7Days.newChatCount).toBe(syncMonth.newChat.count);
    expect(spotlight.last7Days.newOrderCount).toBe(syncMonth.newOrder.count);
    expect(spotlight.last7Days.newPaymentCount).toBe(syncMonth.newPayment.count);
    expect(spotlight.last7Days.newPaymentTotalUsd).toBe(syncMonth.newPayment.totalUsd);
    expect(spotlight.last7Days.completedCount).toBe(syncMonth.completed.count);
    expect(spotlight.last7Days.completedEarnUsd).toBe(syncMonth.completed.earnUsd);
    expect(spotlight.last7Days.completedTipUsd).toBe(syncMonth.completed.tipUsd);
    expect(spotlight.orderCounts.deliveredCount).toBe(syncMonth.ordersDetail.delivered);
    expect(spotlight.orderCounts.inProgressCount).toBe(syncMonth.ordersDetail.inProgress);
    expect(spotlight.orderCounts.inRevisionCount).toBe(syncMonth.ordersDetail.inRevision);
    expect(spotlight.financial.w1).toBe(syncMonth.byWeek.W1.realEarnUsd);
    expect(spotlight.financial.w4).toBe(syncMonth.byWeek.W4.realEarnUsd);
    expect(spotlight.financial.realEarnUsd).toBe(syncMonth.realEarnUsd);
    expect(spotlight.last7Days.adminNotes).toEqual([
      '[W1] Follow up Chibi W1',
      '[W4] Closing rigging W4',
    ]);
  });

  it('3. Isolates W1 <-> W4 metrics and per-week Catatan Admin cleanly without bleed', () => {
    const deckW1 = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      activeMonth: 'Desember 2026',
      selectedWeek: 1,
      aggregationScope: 'week',
      fxRate,
      accounts: [sampleAccount],
      inboxEntries: sampleInboxes,
      orderEntries: sampleOrders,
    });
    const deckW4 = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      activeMonth: 'Desember 2026',
      selectedWeek: 4,
      aggregationScope: 'week',
      fxRate,
      accounts: [sampleAccount],
      inboxEntries: sampleInboxes,
      orderEntries: sampleOrders,
    });

    expect(deckW1.accountSpotlights[0]!.last7Days.adminNotes).toEqual([
      'Follow up Chibi W1',
    ]);
    expect(deckW4.accountSpotlights[0]!.last7Days.adminNotes).toEqual([
      'Closing rigging W4',
    ]);
    expect(deckW1.accountSpotlights[0]!.last7Days.completedCount).toBe(1);
    expect(deckW1.accountSpotlights[0]!.last7Days.completedTipUsd).toBe(5);
    expect(deckW4.accountSpotlights[0]!.last7Days.completedCount).toBe(1);
    expect(deckW4.accountSpotlights[0]!.last7Days.completedTipUsd).toBe(20);
    expect(deckW1.accountSpotlights[0]!.last7Days.newPaymentCount).toBe(0);
    expect(deckW4.accountSpotlights[0]!.last7Days.newPaymentCount).toBe(1);

    // Round-trip per-week notes through buildWeeklyAccountMetaPayload (no SQL migration needed)
    let base: Last7DaysActivity = {
      newChatCount: 0,
      newChatNotes: '',
      newOrderCount: 0,
      newOrderItems: [],
      newPaymentCount: 0,
      newPaymentItems: [],
      completedCount: 0,
      completedEarnUsd: 0,
      completedTipUsd: 0,
      adminNotes: [],
    };
    base = setWeeklyAdminNotesForWeek(base, 'w1', ['Note W1 Alpha']);
    base = setWeeklyAdminNotesForWeek(base, 'w4', ['Note W4 Omega']);

    const persisted = buildWeeklyAccountMetaPayload({ last7Days: base });
    const restoredMap = parseWeeklyAdminNotesMap(persisted.last7Days);
    expect(getWeeklyAdminNotesForWeek(persisted.last7Days, 'w1')).toEqual([
      'Note W1 Alpha',
    ]);
    expect(getWeeklyAdminNotesForWeek(persisted.last7Days, 'w2')).toEqual([]);
    expect(getWeeklyAdminNotesForWeek(persisted.last7Days, 'w4')).toEqual([
      'Note W4 Omega',
    ]);
    expect(restoredMap.w3).toEqual([]);
  });

  it('4. Dynamic Island no longer renders W1-W4 Week Switcher and Weekly Report renders Big Week Switcher + Read-Only Auto-Sync', () => {
    const islandSrc = readRepoFile('components/dynamic-island-toolbar.tsx');
    expect(islandSrc).not.toContain('handleWeekChange');
    expect(islandSrc).not.toContain('WEEK_LIST.map');

    const weeklyPageSrc = readRepoFile('app/dashboard/finance/weekly/page.tsx');
    expect(weeklyPageSrc).toContain('weekly-big-week-switcher');
    expect(weeklyPageSrc).toContain('Auto-Sync Daily Sheet');
    expect(weeklyPageSrc).toContain('Edit di Daily Sheet');
    expect(weeklyPageSrc).toContain('computeMonthlyAccountActivityFromDaily');
    expect(weeklyPageSrc).toContain('setWeeklyAdminNotesForWeek');
    expect(weeklyPageSrc).not.toContain('showWeekSelector');
    expect(weeklyPageSrc).not.toContain('Tambah jenis komisi...');
    expect(weeklyPageSrc).not.toContain('Catatan prospek chat...');
    expect(weeklyPageSrc).not.toContain('e.g. 1 - Chibi...');
    expect(weeklyPageSrc).not.toContain('e.g. 1 - Banner...');
    expect(weeklyPageSrc).not.toContain('onWeekCellChange');
    expect(weeklyPageSrc).not.toContain('handlePotentialChange');

    const monthlyPageSrc = readRepoFile('app/dashboard/finance/monthly/page.tsx');
    expect(monthlyPageSrc).toContain('computeMonthlyAccountActivityFromDaily');
    expect(monthlyPageSrc).toContain('Auto-Sync Daily Sheet');
    expect(monthlyPageSrc).toContain('inboxEntries: studioInboxEntries');
    expect(monthlyPageSrc).not.toContain('handleUpdateAccountWeek');

    const weeklyPdfSrc = readRepoFile(
      'components/reports/studio-weekly-report-pdf.tsx'
    );
    expect(weeklyPdfSrc).toContain('inboxEntries: props.inboxEntries');
    expect(weeklyPdfSrc).toContain("aggregationScope: 'week'");
    expect(weeklyPdfSrc).toContain('wrap={false}');

    const monthlyPdfSrc = readRepoFile(
      'components/reports/studio-monthly-report-pdf.tsx'
    );
    expect(monthlyPdfSrc).toContain('inboxEntries: props.inboxEntries');
    expect(monthlyPdfSrc).toContain("aggregationScope: 'month'");
    expect(monthlyPdfSrc).toContain('wrap={false}');
  });
});
