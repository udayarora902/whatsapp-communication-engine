import { Contact } from '@prisma/client';

export interface ContactDefaults {
  waId?: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  source?: string;
  attributes?: Record<string, unknown>;
  // Customer initiated messages must never be dropped, so inbound creation skips the plan limit.
  bypassPlanLimit?: boolean;
}

export interface ContactLookupPort {
  findOrCreateByPhone(
    organizationId: string,
    phoneE164: string,
    defaults?: ContactDefaults,
  ): Promise<Contact>;
  getById(organizationId: string, contactId: string): Promise<Contact>;
  isSuppressed(organizationId: string, phoneE164: string): Promise<boolean>;
  buildTemplateContext(contact: Contact): Record<string, unknown>;
}

export interface SegmentResolutionPort {
  resolveContactIds(
    organizationId: string,
    source: { segmentId?: string; rules?: unknown; contactIds?: string[]; tagIds?: string[] },
    options?: { batchSize?: number; excludeOptedOut?: boolean },
  ): AsyncIterable<string[]>;
}
