import { describe, expect, it } from 'vitest';
import {
  normalizeWhatsappUrl,
  validateAndBuildFreelancerInsertPayload,
} from '@/lib/freelance-utils';

describe('normalizeWhatsappUrl', () => {
  it('converts local-format wa.me links (leading 0) to 62', () => {
    expect(normalizeWhatsappUrl('https://wa.me/089625173419')).toBe(
      'https://wa.me/6289625173419'
    );
  });

  it('accepts raw phone numbers in common formats', () => {
    expect(normalizeWhatsappUrl('089625173419')).toBe('https://wa.me/6289625173419');
    expect(normalizeWhatsappUrl('89625173419')).toBe('https://wa.me/6289625173419');
    expect(normalizeWhatsappUrl('+62 896-2517-3419')).toBe('https://wa.me/6289625173419');
  });

  it('keeps already-correct links unchanged', () => {
    expect(normalizeWhatsappUrl('https://wa.me/6283197348557')).toBe(
      'https://wa.me/6283197348557'
    );
  });

  it('handles wa.me without protocol and api.whatsapp.com links', () => {
    expect(normalizeWhatsappUrl('wa.me/083197348557')).toBe('https://wa.me/6283197348557');
    expect(
      normalizeWhatsappUrl('https://api.whatsapp.com/send?phone=083197348557&text=hi')
    ).toBe('https://wa.me/6283197348557');
  });

  it('stores the unfilled form placeholder as empty instead of a broken link', () => {
    expect(normalizeWhatsappUrl('https://wa.me/628')).toBe('');
    expect(normalizeWhatsappUrl('   ')).toBe('');
    expect(normalizeWhatsappUrl(undefined)).toBe('');
  });

  it('leaves non-WhatsApp URLs untouched', () => {
    expect(normalizeWhatsappUrl('https://instagram.com/someone')).toBe(
      'https://instagram.com/someone'
    );
  });
});

describe('validateAndBuildFreelancerInsertPayload whatsapp normalization', () => {
  it('normalizes whatsapp_url in the insert payload', () => {
    const built = validateAndBuildFreelancerInsertPayload({
      studio_id: 'clove',
      account_id: 'acc-velora',
      name: 'Zul',
      whatsapp_url: 'https://wa.me/089625173419',
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.payload.whatsapp_url).toBe('https://wa.me/6289625173419');
    }
  });
});
