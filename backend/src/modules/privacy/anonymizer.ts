import { createHash } from 'node:crypto';
import { OptInStatus, Prisma } from '@prisma/client';

export const ERASED_MARKER = '[erased]';
export const ERASED_PHONE_PREFIX = 'erased:';
export const SUPPRESSION_REASON_ERASURE = 'privacy_erasure';

// The placeholder is derived from the random contact id, never from the phone number, so it
// cannot be reversed by hashing every possible phone number. It stays unique per organization
// because contact ids are unique.
export function erasedPhonePlaceholder(contactId: string): string {
  const digest = createHash('sha256').update(`contact:${contactId}`).digest('hex');
  return `${ERASED_PHONE_PREFIX}${digest.slice(0, 24)}`;
}

export function isErasedPhone(phone: string): boolean {
  return phone.startsWith(ERASED_PHONE_PREFIX);
}

export function anonymizedContactData(
  contactId: string,
  now: Date,
): Prisma.ContactUncheckedUpdateManyInput {
  return {
    phoneE164: erasedPhonePlaceholder(contactId),
    waId: null,
    email: null,
    firstName: null,
    lastName: null,
    fullName: null,
    externalId: null,
    locale: null,
    timezone: null,
    city: null,
    country: null,
    lastOrderId: null,
    attributes: {},
    optInStatus: OptInStatus.OPTED_OUT,
    optedOutAt: now,
    erasedAt: now,
    deletedAt: now,
  };
}

export function redactedMessageData(): Prisma.MessageUncheckedUpdateManyInput {
  return {
    body: ERASED_MARKER,
    payload: { erased: true },
    providerResponse: Prisma.DbNull,
    mediaKey: null,
    mediaMimeType: null,
    errorMessage: null,
  };
}

export function redactedCampaignRecipientData(
  contactId: string,
): Prisma.CampaignRecipientUncheckedUpdateManyInput {
  return { phoneE164: erasedPhonePlaceholder(contactId), variables: {} };
}

// Storage keys are deleted only when they belong to the organization, so a corrupted row can
// never cause another tenant's object to be removed.
export function tenantMediaKeys(organizationId: string, keys: Array<string | null>): string[] {
  const prefix = `${organizationId}/`;
  const unique = new Set<string>();
  for (const key of keys) {
    if (key && key.startsWith(prefix) && !key.includes('..')) {
      unique.add(key);
    }
  }
  return [...unique];
}
