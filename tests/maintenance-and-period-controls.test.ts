import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAINTENANCE_MODE,
  isUserBlockedByMaintenance,
  normalizeMaintenanceMode,
} from '@/lib/maintenance-mode';
import {
  getCurrentWibDateParts,
  getPeriodsEligibleForAutoLock,
  getPreviousPeriodKeyFromKey,
  validatePeriodDeletionGuard,
  type PeriodLike,
} from '@/lib/period-utils';

describe('Batch A — Maintenance Mode Policy & Monthly Period Controls (Auto-Lock Tgl 10 WIB + Delete Guardrails)', () => {
  describe('TASK 1 (#2): Maintenance Mode Policy', () => {
    it('blocks Tier 2, Tier 3, and Tier 4 when enabled: true while Tier 1 Super Admin retains full access', () => {
      const activeMaint = normalizeMaintenanceMode({
        enabled: true,
        title: 'Pemeliharaan Terjadwal',
        message: 'Sedang upgrade sistem database.',
        estimatedEnd: '18:30 WIB',
        updatedBy: 'Super Admin',
        updatedAt: '2026-11-30T11:00:00Z',
      });

      expect(activeMaint.enabled).toBe(true);
      expect(activeMaint.title).toBe('Pemeliharaan Terjadwal');
      expect(activeMaint.estimatedEnd).toBe('18:30 WIB');

      // Tier 1 Super Admin is NEVER locked out
      expect(isUserBlockedByMaintenance(activeMaint, 1)).toBe(false);

      // Tier 2 (Kepala RU), Tier 3 (Koordinator), Tier 4 (Admin / Finance PIC) are strictly blocked
      expect(isUserBlockedByMaintenance(activeMaint, 2)).toBe(true);
      expect(isUserBlockedByMaintenance(activeMaint, 3)).toBe(true);
      expect(isUserBlockedByMaintenance(activeMaint, 4)).toBe(true);
    });

    it('allows ALL roles (Tier 1–4) when enabled: false and fails open cleanly on missing config', () => {
      const disabledMaint = normalizeMaintenanceMode(null);
      expect(disabledMaint).toEqual(DEFAULT_MAINTENANCE_MODE);
      expect(disabledMaint.enabled).toBe(false);

      for (const tier of [1, 2, 3, 4]) {
        expect(isUserBlockedByMaintenance(disabledMaint, tier)).toBe(false);
        expect(isUserBlockedByMaintenance(null, tier)).toBe(false);
        expect(isUserBlockedByMaintenance(undefined, tier)).toBe(false);
      }
    });

    it('preserves valid backgroundGifUrl (https, /path, data:image/gif) and clamps/defaults backgroundBlurPx cleanly', () => {
      const withHttpsGif = normalizeMaintenanceMode({
        enabled: true,
        backgroundGifUrl: 'https://cdn.example.com/maintenance-loop.gif',
        backgroundBlurPx: 2,
      });
      expect(withHttpsGif.backgroundGifUrl).toBe(
        'https://cdn.example.com/maintenance-loop.gif'
      );
      expect(withHttpsGif.backgroundBlurPx).toBe(2);

      const withLocalPath = normalizeMaintenanceMode({
        enabled: true,
        backgroundGifUrl: ' /maintenance-bg.gif ',
      });
      expect(withLocalPath.backgroundGifUrl).toBe('/maintenance-bg.gif');
      expect(withLocalPath.backgroundBlurPx).toBe(3); // default subtle blur 3px

      const withDataGif = normalizeMaintenanceMode({
        enabled: true,
        backgroundGifUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        backgroundBlurPx: 99,
      });
      expect(withDataGif.backgroundGifUrl).toMatch(/^data:image\/gif;base64,/);
      expect(withDataGif.backgroundBlurPx).toBe(12); // clamped to max 12px

      const withLargeDataGif = normalizeMaintenanceMode({
        enabled: true,
        backgroundGifUrl: `data:image/gif;charset=utf-8;base64,${'A'.repeat(120_000)}`,
        backgroundBlurPx: 3,
      });
      expect(withLargeDataGif.backgroundGifUrl?.length).toBeGreaterThan(120_000);
      expect(withLargeDataGif.backgroundBlurPx).toBe(3);

      const withNegativeBlurAndUnsafeUrl = normalizeMaintenanceMode({
        enabled: true,
        backgroundGifUrl: 'javascript:alert(1)',
        backgroundBlurPx: -5,
      });
      expect(withNegativeBlurAndUnsafeUrl.backgroundGifUrl).toBe('');
      expect(withNegativeBlurAndUnsafeUrl.backgroundBlurPx).toBe(0); // clamped to min 0px

      const withProtocolRelative = normalizeMaintenanceMode({
        enabled: false,
        backgroundGifUrl: '//evil.example.com/a.gif',
        backgroundBlurPx: Number.NaN,
      });
      expect(withProtocolRelative.backgroundGifUrl).toBe('');
      expect(withProtocolRelative.backgroundBlurPx).toBe(3);
    });
  });

  describe('TASK 2 (#3): Auto-Lock Tanggal 10 WIB & Manual Unlock Override', () => {
    const samplePeriods: PeriodLike[] = [
      { period_key: '2027-01', label: 'Januari 2027', status: 'OPEN' },
      { period_key: '2026-12', label: 'Desember 2026', status: 'OPEN' },
      { period_key: '2026-11', label: 'November 2026', status: 'OPEN' },
      { period_key: '2026-10', label: 'Oktober 2026', status: 'OPEN' },
      { period_key: '2026-09', label: 'September 2026', status: 'LOCKED' },
    ];

    it('keeps previous month (2026-11) OPEN on 2026-12-09 WIB, while older unclosed 2026-10 is eligible', () => {
      const eligible = getPeriodsEligibleForAutoLock(
        samplePeriods,
        { year: 2026, month: 12, day: 9 },
        []
      );

      // Days 1–9 grace window: 2026-11 stays OPEN
      expect(eligible).not.toContain('2026-11');
      // Current & future months are NEVER auto-locked
      expect(eligible).not.toContain('2026-12');
      expect(eligible).not.toContain('2027-01');
      // Already LOCKED month is skipped
      expect(eligible).not.toContain('2026-09');
      // Strictly older unclosed month (2026-10) IS eligible
      expect(eligible).toEqual(['2026-10']);
    });

    it('marks previous month (2026-11) eligible for auto-lock starting on 2026-12-10 WIB', () => {
      const eligible = getPeriodsEligibleForAutoLock(
        samplePeriods,
        { year: 2026, month: 12, day: 10 },
        []
      );

      expect(eligible).toEqual(['2026-11', '2026-10']);
      expect(eligible).not.toContain('2026-12');
      expect(eligible).not.toContain('2027-01');
    });

    it('skips manually unlocked periods so Super Admin intentional unlock is never immediately re-locked', () => {
      const eligible = getPeriodsEligibleForAutoLock(
        samplePeriods,
        { year: 2026, month: 12, day: 10 },
        ['2026-11']
      );

      expect(eligible).not.toContain('2026-11');
      expect(eligible).toEqual(['2026-10']);

      const eligibleBothUnlocked = getPeriodsEligibleForAutoLock(
        samplePeriods,
        { year: 2026, month: 12, day: 25 },
        ['2026-11', '2026-10']
      );
      expect(eligibleBothUnlocked).toEqual([]);
    });

    it('handles year boundary (Januari 2027 -> Desember 2026) and UTC+7 WIB conversion accurately', () => {
      expect(getPreviousPeriodKeyFromKey('2027-01')).toBe('2026-12');

      // 2027-01-09 17:05 UTC === 2027-01-10 00:05 WIB -> day 10 WIB!
      const wibParts = getCurrentWibDateParts(
        new Date('2027-01-09T17:05:00.000Z')
      );
      expect(wibParts).toEqual({ year: 2027, month: 1, day: 10 });

      const eligible = getPeriodsEligibleForAutoLock(
        [
          { period_key: '2027-01', status: 'OPEN' },
          { period_key: '2026-12', status: 'OPEN' },
        ],
        wibParts,
        []
      );
      expect(eligible).toEqual(['2026-12']);
    });
  });

  describe('TASK 2 (#3): Delete Monthly Period Safety Guardrails', () => {
    it('rejects deleting a LOCKED period with HTTP 400 unlock-first message', () => {
      const periods: PeriodLike[] = [
        { period_key: '2026-12', label: 'Desember 2026', status: 'OPEN' },
        { period_key: '2026-11', label: 'November 2026', status: 'LOCKED' },
      ];

      const res = validatePeriodDeletionGuard(periods, '2026-11');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(400);
        expect(res.error.toLowerCase()).toContain('unlock');
      }
    });

    it('rejects deleting the sole remaining period even when OPEN', () => {
      const solePeriod: PeriodLike[] = [
        { period_key: '2026-12', label: 'Desember 2026', status: 'OPEN' },
      ];

      const res = validatePeriodDeletionGuard(solePeriod, '2026-12');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(400);
        expect(res.error).toContain('satu-satunya');
      }
    });

    it('allows deleting an OPEN period when at least one other period remains, and rejects invalid/missing keys', () => {
      const periods: PeriodLike[] = [
        { period_key: '2026-12', label: 'Desember 2026', status: 'OPEN' },
        { period_key: '2026-11', label: 'November 2026', status: 'OPEN' },
      ];

      const allowed = validatePeriodDeletionGuard(periods, '2026-12');
      expect(allowed.ok).toBe(true);
      if (allowed.ok) {
        expect(allowed.target.period_key).toBe('2026-12');
      }

      const badFormat = validatePeriodDeletionGuard(periods, 'Desember-2026');
      expect(badFormat.ok).toBe(false);
      if (!badFormat.ok) expect(badFormat.status).toBe(400);

      const missing = validatePeriodDeletionGuard(periods, '2027-05');
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.status).toBe(404);
    });
  });
});
