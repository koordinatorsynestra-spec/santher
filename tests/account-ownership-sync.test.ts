import { beforeEach, describe, expect, it } from 'vitest';
import {
  filterAccountsForViewer,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  type StudioAccount,
  type ViewerProfile,
} from '@/lib/workspace-store';

function makeAccount(
  id: string,
  name: string,
  platform: string,
  adminName: string,
  picUserId: string | null = null
): StudioAccount {
  return {
    id,
    name,
    platform,
    handle: '',
    adminName,
    picUserId,
    status: 'Active',
    w1: 0,
    w2: 0,
    w3: 0,
    w4: 0,
    ordersDetail: {
      inProgress: 0,
      inRevision: 0,
      delivered: 0,
      activeOrderItems: [],
      realEarnUsdOverride: null,
      queueCount: 0,
      potentialEarnUsd: 0,
    },
    last7Days: {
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
    },
    kpiChecklist: [],
  };
}

describe('Account Ownership Sync & Tier 4 Strict Scoping (Bug #2)', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTest();
  });

  it('scopes Anggi Wanda strictly to Jobbusikeru & Minttara (ZERO Greenvielle) even if stale seed adminName says Anggi on Greenvielle', () => {
    const adminViewer: ViewerProfile = {
      id: 'eadfdaea-8949-456f-86b3-11a19ad0666d',
      label: 'Admin Satu',
      name: 'Admin Satu',
      email: 'admin1@santer.local',
      role: 'Admin',
      roles: ['Admin'],
      isCustomTier: 4,
      allowedStudios: ['synestra'],
      assignedAccounts: ['acc-slot-a', 'acc-slot-b'],
      status: 'Active',
    };

    // Simulate Tier 4 RLS scenario where Slot C still carries stale seed adminName = Admin Satu
    const synestraAccounts: StudioAccount[] = [
      makeAccount('acc-synestra-studio', 'Synestra Studio', 'VGen', 'Belum ditugaskan'),
      makeAccount('acc-slot-c', 'Slot C', 'Ko-fi', 'Admin Satu'),
      makeAccount('acc-slot-d', 'Slot D', 'VGen', 'Admin Dua'),
      makeAccount('acc-slot-a', 'Slot A', 'Etsy', 'Admin Satu', adminViewer.id),
      makeAccount('acc-slot-b', 'Slot B', 'Ko-fi', 'Admin Satu', adminViewer.id),
      makeAccount('acc-slot-e', 'Slot E', 'VGen', 'Belum ditugaskan'),
    ];

    const visible = filterAccountsForViewer(adminViewer, 'Synestra', synestraAccounts);
    expect(visible.map((a) => a.id)).toEqual(['acc-slot-a', 'acc-slot-b']);
    expect(visible.some((a) => a.id === 'acc-slot-c')).toBe(false);
  });

  it('reflects account reassignment immediately for Tier 4 Admin without stale adminName bleed', () => {
    const adminViewer: ViewerProfile = {
      id: 'eadfdaea-8949-456f-86b3-11a19ad0666d',
      label: 'Admin Satu',
      name: 'Admin Satu',
      email: 'admin1@santer.local',
      role: 'Admin',
      roles: ['Admin'],
      isCustomTier: 4,
      allowedStudios: ['synestra'],
      assignedAccounts: ['acc-slot-a', 'acc-slot-b'],
      status: 'Active',
    };

    const accounts = [
      makeAccount('acc-slot-c', 'Slot C', 'Ko-fi', 'Admin Tiga'),
      makeAccount('acc-slot-a', 'Slot A', 'Etsy', 'Admin Satu', adminViewer.id),
      makeAccount('acc-slot-b', 'Slot B', 'Ko-fi', 'Admin Satu', adminViewer.id),
      makeAccount('acc-slot-e', 'Slot E', 'VGen', 'Belum ditugaskan'),
    ];

    // Before reassignment: strictly Slot A + Slot B
    expect(
      filterAccountsForViewer(adminViewer, 'Synestra', accounts).map((a) => a.id)
    ).toEqual(['acc-slot-a', 'acc-slot-b']);

    // After Koordinator reassigns Slot E to Admin Satu and removes Slot B:
    const reassignedViewer: ViewerProfile = {
      ...adminViewer,
      assignedAccounts: ['acc-slot-a', 'acc-slot-e'],
    };
    expect(
      filterAccountsForViewer(reassignedViewer, 'Synestra', accounts).map((a) => a.id)
    ).toEqual(['acc-slot-a', 'acc-slot-e']);
  });

  it('initializes clean empty editable templates across Santer units when DB accounts are not hydrated yet', () => {
    const store = readWorkspaceStore();
    expect(store.records['Oktober 2026']?.Synestra?.accounts ?? []).toEqual([]);
    expect(store.records['November 2026']?.Graviora?.accounts ?? []).toEqual([]);
  });
});
