import { describe, expect, it } from 'vitest';
import { resolveLtkInvoiceLogoStudio } from '@/lib/ltk-invoice-utils';

describe('resolveLtkInvoiceLogoStudio', () => {
  it('Graviora LTK - Admin 1 uses the Synestra logo', () => {
    expect(resolveLtkInvoiceLogoStudio('Graviora', { id: 'acc-graviora-ltk', name: 'Graviora LTK - Admin 1' })).toBe('Synestra');
    expect(resolveLtkInvoiceLogoStudio('graviora', { id: 'other-id', name: 'Graviora LTK - Admin 1' })).toBe('Synestra');
  });

  it('Graviora LTK - Admin 2 keeps the Graviora logo', () => {
    expect(resolveLtkInvoiceLogoStudio('Graviora', { id: 'acc-graviora-admin-2-rrk2', name: 'Graviora LTK - Admin 2' })).toBeNull();
  });

  it('no LTK account or another studio keeps the studio logo', () => {
    expect(resolveLtkInvoiceLogoStudio('Graviora', null)).toBeNull();
    expect(resolveLtkInvoiceLogoStudio('Graviora', { id: undefined, name: undefined })).toBeNull();
    expect(resolveLtkInvoiceLogoStudio('Synestra', { id: 'acc-graviora-ltk', name: 'Graviora LTK - Admin 1' })).toBeNull();
    expect(resolveLtkInvoiceLogoStudio('Graviora', { id: 'acc-x', name: 'Admin 1 VGen' })).toBeNull();
  });
});
