import { Prisma } from '@prisma/client';
import {
  anonymizedContactData,
  ERASED_MARKER,
  erasedPhonePlaceholder,
  isErasedPhone,
  redactedCampaignRecipientData,
  redactedMessageData,
  tenantMediaKeys,
} from './anonymizer';

const CONTACT_ID = '6f0f5d1e-2c55-4b8e-9d3c-111111111111';

describe('anonymizer', () => {
  it('derives a stable placeholder that does not contain the phone number', () => {
    const placeholder = erasedPhonePlaceholder(CONTACT_ID);
    expect(placeholder).toMatch(/^erased:[0-9a-f]{24}$/);
    expect(erasedPhonePlaceholder(CONTACT_ID)).toBe(placeholder);
    expect(erasedPhonePlaceholder('another-id')).not.toBe(placeholder);
    expect(isErasedPhone(placeholder)).toBe(true);
    expect(isErasedPhone('+919876543210')).toBe(false);
  });

  it('clears every identifying contact field and marks it erased and deleted', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const data = anonymizedContactData(CONTACT_ID, now);
    expect(data).toMatchObject({
      waId: null,
      email: null,
      firstName: null,
      lastName: null,
      fullName: null,
      externalId: null,
      attributes: {},
      optInStatus: 'OPTED_OUT',
      erasedAt: now,
      deletedAt: now,
    });
    expect(data.phoneE164).toBe(erasedPhonePlaceholder(CONTACT_ID));
  });

  it('redacts message bodies, payloads, provider responses and media references', () => {
    const data = redactedMessageData();
    expect(data.body).toBe(ERASED_MARKER);
    expect(data.payload).toEqual({ erased: true });
    expect(data.providerResponse).toBe(Prisma.DbNull);
    expect(data.mediaKey).toBeNull();
  });

  it('replaces campaign recipient phone snapshots and variables', () => {
    expect(redactedCampaignRecipientData(CONTACT_ID)).toEqual({
      phoneE164: erasedPhonePlaceholder(CONTACT_ID),
      variables: {},
    });
  });

  it('keeps only unique media keys under the organization prefix', () => {
    const keys = tenantMediaKeys('org-a', [
      'org-a/media/1.png',
      'org-a/media/1.png',
      'org-b/media/2.png',
      null,
      'org-a/../org-b/x',
    ]);
    expect(keys).toEqual(['org-a/media/1.png']);
  });
});
