import { describe, expect, it } from 'vitest';
import {
  cleanInboxProductText,
  decodeInboxNotesMeta,
  encodeInboxNotesWithMeta,
} from '@/lib/persistence-meta';
import { decodeOrderNotesMeta, encodeOrderNotesWithMeta } from '@/lib/daily-carryover';

// Real shapes found in inbox_entries / order_entries (Dec 2026).
const STACKED_VGEN =
  'boost (VGen Payments)<!--CL_INBOX_META:{"wk":1,"dt":"2026-12-01","fp":10,"pm":"VGen Payments"}--> (VGen Payments)<!--SW_INBOX_META:{"wk":1,"dt":"2026-12-01","pm":"VGen Payments"}-->';
const STACKED_PARTIAL =
  'Vtuber Model (VGen Payments)<!--CL_INBOX_META:{"wk":1,"dt":"2026-12-01","fp":10,"pm":"VGen Payments","st":"Partial"}--> (VGen Payments)<!--SW_INBOX_META:{"wk":1,"dt":"2026-12-01","pm":"VGen Payments","st":"Partial"}-->';
const STACKED_PAYPAL =
  'SKEB Background (PayPal)<!--CL_INBOX_META:{"wk":1,"dt":"2026-12-01","fp":10,"pm":"PayPal"}--> (VGen Payments)<!--SW_INBOX_META:{"wk":1,"dt":"2026-12-01","pm":"VGen Payments"}-->';
const LEGACY_ONLY =
  'Milestones (PayPal)<!--CL_INBOX_META:{"wk":3,"dt":"2026-11-27","pm":"PayPal"}-->';
const CURRENT_ONLY =
  'vtuber model (VGen Payments)<!--SW_INBOX_META:{"wk":3,"dt":"2026-12-01","fp":10,"pm":"VGen Payments"}-->';

describe('decodeInboxNotesMeta with legacy CL_ markers', () => {
  it('stacked CL + SW: clean product, legacy fee kept', () => {
    const d = decodeInboxNotesMeta(STACKED_VGEN);
    expect(d.product).toBe('boost');
    expect(d.paymentMethod).toBe('VGen Payments');
    expect(d.week).toBe(1);
    expect(d.date).toBe('2026-12-01');
    expect(d.feePct).toBe(10);
  });

  it('keeps Partial status', () => {
    const d = decodeInboxNotesMeta(STACKED_PARTIAL);
    expect(d.product).toBe('Vtuber Model');
    expect(d.status).toBe('Partial');
  });

  it('legacy PayPal beats the VGen default written by a legacy-unaware save', () => {
    const d = decodeInboxNotesMeta(STACKED_PAYPAL);
    expect(d.product).toBe('SKEB Background');
    expect(d.paymentMethod).toBe('PayPal');
  });

  it('legacy-only marker (older months) is decoded too', () => {
    const d = decodeInboxNotesMeta(LEGACY_ONLY);
    expect(d.product).toBe('Milestones');
    expect(d.paymentMethod).toBe('PayPal');
    expect(d.week).toBe(3);
  });

  it('current-only marker unchanged', () => {
    const d = decodeInboxNotesMeta(CURRENT_ONLY);
    expect(d.product).toBe('vtuber model');
    expect(d.paymentMethod).toBe('VGen Payments');
    expect(d.feePct).toBe(10);
  });

  it('explicit SW non-default payment method still wins over legacy', () => {
    const d = decodeInboxNotesMeta(
      'YCH (Stripe)<!--CL_INBOX_META:{"pm":"PayPal"}--> (Stripe)<!--SW_INBOX_META:{"pm":"Stripe"}-->'
    );
    expect(d.product).toBe('YCH');
    expect(d.paymentMethod).toBe('Stripe');
  });

  it('re-encoding heals the stored text (single SW marker, clean product)', () => {
    const d = decodeInboxNotesMeta(STACKED_PAYPAL);
    const enc = encodeInboxNotesWithMeta(d.product, d.paymentMethod, {
      week: d.week,
      date: d.date,
      feePct: d.feePct,
    });
    expect(enc).toBe(
      'SKEB Background (PayPal)<!--SW_INBOX_META:{"wk":1,"dt":"2026-12-01","fp":10,"pm":"PayPal"}-->'
    );
    expect(encodeInboxNotesWithMeta(STACKED_VGEN, 'VGen Payments', {})).toBe(
      'boost (VGen Payments)<!--SW_INBOX_META:{"pm":"VGen Payments"}-->'
    );
    expect(cleanInboxProductText(STACKED_VGEN)).toBe('boost');
  });
});

describe('decodeOrderNotesMeta with legacy CL_ markers', () => {
  it('restores talent, executor and deadline lost behind a default SW marker', () => {
    const d = decodeOrderNotesMeta(
      '<!--CL_ORDER_META:{"dl":"2027-01-02","t1":"Dipus","ex":"Freelance Luar"}--> <!--SW_ORDER_META:{"dl":"2026-12-01"}-->'
    );
    expect(d.notes).toBe('');
    expect(d.meta.talent1).toBe('Dipus');
    expect(d.meta.executorType).toBe('Freelance Luar');
    expect(d.meta.deadlineDate).toBe('2027-01-02');
  });

  it('keeps human notes and SW values; carry-over tag stays visible', () => {
    const d = decodeOrderNotesMeta(
      '[Carry-Over 2026-11] <!--CL_ORDER_META:{"dl":"2026-11-01"}--> <!--SW_ORDER_META:{"dl":"2026-11-01","ex":"Freelance Luar"}-->'
    );
    expect(d.notes).toBe('[Carry-Over 2026-11]');
    expect(d.meta.executorType).toBe('Freelance Luar');
    expect(d.meta.deadlineDate).toBe('2026-11-01');
  });

  it('explicit non-default SW deadline wins', () => {
    const d = decodeOrderNotesMeta(
      '<!--CL_ORDER_META:{"dl":"2027-01-02","t1":"A"}--> <!--SW_ORDER_META:{"dl":"2026-12-20","t1":"B"}-->'
    );
    expect(d.meta.deadlineDate).toBe('2026-12-20');
    expect(d.meta.talent1).toBe('B');
  });

  it('re-encoding drops the legacy marker', () => {
    const raw = '<!--CL_ORDER_META:{"dl":"2027-01-02","t1":"Dipus"}--> <!--SW_ORDER_META:{"dl":"2026-12-01"}-->';
    const d = decodeOrderNotesMeta(raw);
    expect(encodeOrderNotesWithMeta(d.notes, d.meta)).toBe(
      '<!--SW_ORDER_META:{"dl":"2027-01-02","t1":"Dipus"}-->'
    );
  });
});
