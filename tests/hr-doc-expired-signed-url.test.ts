import { describe, expect, it } from 'vitest';
import {
  isDirectRenderableDocUrl,
  isPrivateStorageObjectUrl,
} from '@/lib/hr-documents-utils';

const SB = 'https://flodzpqvoqusasmtmhqd.supabase.co/storage/v1/object';

describe('HR document preview: stored private signed URLs are not rendered directly', () => {
  it('detects private-bucket signed/authenticated URLs (hr-vault & legacy proofs/hr-vault)', () => {
    expect(
      isPrivateStorageObjectUrl(`${SB}/sign/proofs/hr-vault/abcdef12/1700-ktp.webp?token=old`)
    ).toBe(true);
    expect(isPrivateStorageObjectUrl(`${SB}/sign/hr-vault/member/u1/ktp-1.png?token=x`)).toBe(true);
    expect(isPrivateStorageObjectUrl(`${SB}/authenticated/proofs/a/b.pdf`)).toBe(true);
    expect(isPrivateStorageObjectUrl(`${SB}/public/avatars/u1.png`)).toBe(false);
    expect(isPrivateStorageObjectUrl('hr-vault/abcdef12/1700-ktp.webp')).toBe(false);
    expect(isPrivateStorageObjectUrl(null)).toBe(false);
  });

  it('keeps data:/blob:/public/external URLs renderable but rejects expired private signed URLs', () => {
    expect(isDirectRenderableDocUrl(`${SB}/sign/proofs/hr-vault/abcdef12/x.webp?token=old`)).toBe(false);
    expect(isDirectRenderableDocUrl(`${SB}/public/avatars/u1.png`)).toBe(true);
    expect(isDirectRenderableDocUrl('https://example.com/doc.pdf')).toBe(true);
    expect(isDirectRenderableDocUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isDirectRenderableDocUrl('blob:https://app/123')).toBe(true);
    expect(isDirectRenderableDocUrl('/logos/synestra.png')).toBe(true);
    expect(isDirectRenderableDocUrl('hr-vault/abcdef12/x.webp')).toBe(false);
    expect(isDirectRenderableDocUrl('')).toBe(false);
  });
});
