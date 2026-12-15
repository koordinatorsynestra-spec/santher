import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSubmitLockController } from '@/lib/hooks/use-submit-lock';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Batch 8 — Instant Flush, Error Visibility & Anti Double-Submit', () => {
  describe('Sedang #10: createSubmitLockController unit behavior', () => {
    it('executes concurrent double-submit task strictly once and drops the second call', async () => {
      const busyStates: boolean[] = [];
      const lock = createSubmitLockController((busy) => busyStates.push(busy));

      let runCount = 0;
      let releaseTask!: () => void;
      const blocker = new Promise<void>((resolve) => {
        releaseTask = resolve;
      });

      const first = lock.run(async () => {
        runCount += 1;
        await blocker;
        return 'saved-1';
      });
      expect(lock.isLocked()).toBe(true);

      const second = lock.run(async () => {
        runCount += 1;
        return 'saved-2';
      });

      await expect(second).resolves.toBeUndefined();
      expect(runCount).toBe(1);

      releaseTask();
      await expect(first).resolves.toBe('saved-1');
      expect(lock.isLocked()).toBe(false);
      expect(busyStates).toEqual([true, false]);
    });

    it('holds lock for at least minLockMs on fast tasks before releasing', async () => {
      const busyStates: boolean[] = [];
      const lock = createSubmitLockController((busy) => busyStates.push(busy));

      const t0 = Date.now();
      const result = await lock.run(() => 'fast-ok', { minLockMs: 40 });
      const elapsed = Date.now() - t0;

      expect(result).toBe('fast-ok');
      expect(elapsed).toBeGreaterThanOrEqual(30);
      expect(lock.isLocked()).toBe(false);
      expect(busyStates).toEqual([true, false]);
    });

    it('releases lock cleanly even when the async task rejects', async () => {
      const busyStates: boolean[] = [];
      const lock = createSubmitLockController((busy) => busyStates.push(busy));

      await expect(
        lock.run(async () => {
          throw new Error('simulated network failure');
        })
      ).rejects.toThrow('simulated network failure');

      expect(lock.isLocked()).toBe(false);
      expect(busyStates).toEqual([true, false]);

      // Subsequent submit works after error recovery
      const recovery = await lock.run(async () => 'recovered');
      expect(recovery).toBe('recovered');
      expect(lock.isLocked()).toBe(false);
    });
  });

  describe('Sedang #5: Immediate flushPendingSupabaseSync() on high-risk controls', () => {
    it('wires flushPendingSupabaseSync in studio-proof-drawer on close, upload, add, move, delete & verified', () => {
      const src = readProjectFile('components/reports/studio-proof-drawer.tsx');
      expect(src).toContain('flushPendingSupabaseSync');
      expect(src).toContain('const handleClose = useCallback');
      expect(src).toContain('await flushPendingSupabaseSync()');
      expect(src).toContain('void flushPendingSupabaseSync()');
      expect(src).toContain("role={toast.tone === 'error' ? 'alert' : 'status'}");
    });

    it('wires flushPendingSupabaseSync in finance/page.tsx on paid toggle and structural mutations', () => {
      const src = readProjectFile('app/dashboard/finance/page.tsx');
      expect(src).toContain('if (patch.is_paid !== undefined)');
      expect(src).toContain('void flushPendingSupabaseSync();');
      // Verify at least add/delete/move/paid/sync triggers call immediate flush
      const flushMatches = src.match(/void flushPendingSupabaseSync\(\)/g) ?? [];
      expect(flushMatches.length).toBeGreaterThanOrEqual(14);
    });

    it('wires flushPendingSupabaseSync in equity/page.tsx on add, move, and verified/category changes', () => {
      const src = readProjectFile('app/dashboard/finance/equity/page.tsx');
      expect(src).toContain(
        "if (patch.isVerified !== undefined || patch.category !== undefined)"
      );
      const flushMatches = src.match(/flushPendingSupabaseSync\(\)/g) ?? [];
      expect(flushMatches.length).toBeGreaterThanOrEqual(8);
    });

    it('wires flushPendingSupabaseSync in dynamic-island-toolbar on FX onBlur and 17k reset', () => {
      const src = readProjectFile('components/dynamic-island-toolbar.tsx');
      expect(src).toContain('onBlur={() => void flushPendingSupabaseSync()}');
      expect(src).toContain('fxRate: DEFAULT_FX_RATE');
    });
  });

  describe('Sedang #9: Visible error banners & optimistic rollback (zero silent swallows)', () => {
    it('removes silent catches and renders visible role="alert" banners across hr, hub, admin, toolbar, and reports', () => {
      const hrSrc = readProjectFile('app/dashboard/ops/hr/page.tsx');
      expect(hrSrc).toContain('role="alert"');
      expect(hrSrc).toContain('documents: prevDocs');
      expect(hrSrc).toContain('setMembers(prevMembersSnapshot)');
      expect(hrSrc).toContain('setTalents(prevTalentsSnapshot)');

      const hubSrc = readProjectFile('app/dashboard/ops/hub/page.tsx');
      expect(hubSrc).toContain('role="alert"');
      expect(hubSrc).toContain('is_pinned: prevPinned');
      expect(hubSrc).toContain('setItems(prevItems)');

      const adminSrc = readProjectFile('app/dashboard/admin/page.tsx');
      expect(adminSrc).not.toContain('.catch(() => {');
      expect(adminSrc).toContain('updateUserRoleAndAccess(editingUserId, { status: prevStatus })');
      expect(adminSrc).toContain("role={toast.tone === 'rose' ? 'alert' : 'status'}");

      const toolbarSrc = readProjectFile('components/dynamic-island-toolbar.tsx');
      expect(toolbarSrc).toContain('setActionError(');
      expect(toolbarSrc).toContain('role="alert"');

      const reportsSrc = readProjectFile('app/dashboard/reports/page.tsx');
      expect(reportsSrc).toContain('setExportError(');
      expect(reportsSrc).toContain('role="alert"');
    });
  });

  describe('Sedang #10: useSubmitLock + disabled wired across all target pages', () => {
    const targetFiles = [
      'app/dashboard/finance/calendar/page.tsx',
      'components/finance/rumah-tangga-workspace.tsx',
      'app/dashboard/ops/sop/page.tsx',
      'app/dashboard/ops/manifest/page.tsx',
      'app/dashboard/finance/inventory/page.tsx',
      'app/dashboard/ops/renstra/page.tsx',
      'app/dashboard/ops/hr/page.tsx',
      'app/dashboard/admin/page.tsx',
    ] as const;

    it.each(targetFiles)('%s uses useSubmitLock and binds disabled lock state', (relPath) => {
      const src = readProjectFile(relPath);
      expect(src).toContain('useSubmitLock');
      expect(src).toContain('runLocked');
      expect(src).toContain('disabled={');
    });
  });
});
