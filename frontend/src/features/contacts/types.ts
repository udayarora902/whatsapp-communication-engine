// Narrow views of the contacts API. The generated schema leaves these responses untyped, so each
// interface lists only the fields the screens read.

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export type OptInStatus = 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';
export const OPT_IN_STATUSES: OptInStatus[] = ['OPTED_IN', 'UNKNOWN', 'OPTED_OUT'];
export const OPT_IN_LABELS: Record<OptInStatus, string> = {
  OPTED_IN: 'Opted in',
  UNKNOWN: 'Not asked',
  OPTED_OUT: 'Opted out',
};

export interface Tag {
  id: string;
  name: string;
  color: string | null;
  _count?: { assignments: number };
}

export interface Contact {
  id: string;
  phoneE164: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  externalId: string | null;
  source: string | null;
  city: string | null;
  country: string | null;
  attributes: Record<string, unknown>;
  optInStatus: OptInStatus;
  optedInAt: string | null;
  optedOutAt: string | null;
  lastMessageAt: string | null;
  lifetimeValue: string | number;
  orderCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  erasedAt: string | null;
  tags: Tag[];
}

export interface ConsentRecord {
  id: string;
  status: OptInStatus;
  source: string;
  channel: string;
  evidence: Record<string, unknown> | null;
  recordedAt: string;
}

export interface Note {
  id: string;
  body: string;
  authorId: string | null;
  createdAt: string;
}

export interface ContactDetail extends Contact {
  recentNotes: Note[];
  recentConsents: ConsentRecord[];
}

export type AttributeType = 'STRING' | 'NUMBER' | 'BOOLEAN' | 'DATE' | 'ENUM' | 'JSON';

export interface AttributeDefinition {
  id: string;
  key: string;
  label: string;
  type: AttributeType;
  options: string[] | null;
  isRequired: boolean;
}

export type TimelineType = 'message' | 'note' | 'consent' | 'campaign_recipient' | 'tag_assigned';

export interface TimelineItem {
  type: TimelineType;
  id: string;
  occurredAt: string;
  data: Record<string, unknown>;
}

export interface TimelinePage {
  items: TimelineItem[];
  nextCursor: string | null;
}

export type ImportStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface ContactImport {
  id: string;
  status: ImportStatus;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  errors: Array<{ row: number; message: string }>;
  mapping: { columns?: Record<string, string> };
  createdAt: string;
  finishedAt: string | null;
}

export interface PrivacyRequest {
  id: string;
  type: 'EXPORT' | 'ERASURE' | string;
  status: string;
  error: string | null;
  hasResult: boolean;
  downloadUrl?: string;
}

export function contactName(c: Pick<Contact, 'fullName' | 'firstName' | 'lastName' | 'phoneE164'>): string {
  const joined = [c.firstName, c.lastName].filter(Boolean).join(' ');
  return c.fullName?.trim() || joined || c.phoneE164;
}
