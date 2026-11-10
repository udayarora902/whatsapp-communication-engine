import { OptInStatus } from '@prisma/client';
import { tryNormalizePhone } from '../../common/utils/phone';

export const SKIP_REASONS = {
  DELETED: 'contact_deleted',
  OPTED_OUT: 'opted_out',
  SUPPRESSED: 'suppressed',
  INVALID_PHONE: 'invalid_phone',
  CANCELLED: 'cancelled',
} as const;

export type SkipReason = (typeof SKIP_REASONS)[keyof typeof SKIP_REASONS];

export interface ExclusionCandidate {
  id: string;
  phoneE164: string;
  optInStatus: OptInStatus;
  deletedAt: Date | null;
}

export interface ExclusionDecision {
  contactId: string;
  phoneE164: string;
  skippedReason: SkipReason | null;
}

// Decides whether a contact may receive a campaign message. The suppression set holds E.164
// numbers already looked up in bulk so the decision itself stays synchronous and testable.
export function classifyRecipient(
  contact: ExclusionCandidate,
  suppressedPhones: ReadonlySet<string>,
): ExclusionDecision {
  const base = { contactId: contact.id, phoneE164: contact.phoneE164 };
  if (contact.deletedAt) {
    return { ...base, skippedReason: SKIP_REASONS.DELETED };
  }
  if (contact.optInStatus === 'OPTED_OUT') {
    return { ...base, skippedReason: SKIP_REASONS.OPTED_OUT };
  }
  const normalized = tryNormalizePhone(contact.phoneE164);
  if (!normalized) {
    return { ...base, skippedReason: SKIP_REASONS.INVALID_PHONE };
  }
  if (suppressedPhones.has(normalized) || suppressedPhones.has(contact.phoneE164)) {
    return { ...base, phoneE164: normalized, skippedReason: SKIP_REASONS.SUPPRESSED };
  }
  return { ...base, phoneE164: normalized, skippedReason: null };
}

export function classifyRecipients(
  contacts: ExclusionCandidate[],
  suppressedPhones: ReadonlySet<string>,
): ExclusionDecision[] {
  return contacts.map((c) => classifyRecipient(c, suppressedPhones));
}
