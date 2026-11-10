import { Contact } from '@prisma/client';

export interface CustomerContext extends Record<string, unknown> {
  id: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string;
  email: string;
  city: string;
  country: string;
  external_id: string;
  last_order_id: string;
  order_count: number;
  lifetime_value: number;
}

const RESERVED_KEYS = new Set([
  'id',
  'first_name',
  'last_name',
  'full_name',
  'phone',
  'email',
  'city',
  'country',
  'external_id',
  'last_order_id',
  'order_count',
  'lifetime_value',
]);

export function splitFullName(fullName: string | null | undefined): {
  first: string;
  last: string;
} {
  const trimmed = (fullName ?? '').trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) {
    return { first: '', last: '' };
  }
  const parts = trimmed.split(' ');
  if (parts.length === 1) {
    return { first: parts[0], last: '' };
  }
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Templates reference {{customer.first_name}} and friends. Missing names fall back to the full
// name split on whitespace so a greeting never renders an empty token when some name exists.
export function buildCustomerContext(contact: Contact): CustomerContext {
  const derived = splitFullName(contact.fullName);
  const firstName = contact.firstName?.trim() || derived.first;
  const lastName = contact.lastName?.trim() || (contact.firstName ? '' : derived.last);
  const fullName =
    contact.fullName?.trim() || [firstName, lastName].filter((p) => p.length > 0).join(' ');
  const base: CustomerContext = {
    id: contact.id,
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    phone: contact.phoneE164,
    email: contact.email ?? '',
    city: contact.city ?? '',
    country: contact.country ?? '',
    external_id: contact.externalId ?? '',
    last_order_id: contact.lastOrderId ?? '',
    order_count: contact.orderCount,
    lifetime_value: toNumber(contact.lifetimeValue),
  };
  const attributes =
    contact.attributes &&
    typeof contact.attributes === 'object' &&
    !Array.isArray(contact.attributes)
      ? (contact.attributes as Record<string, unknown>)
      : {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!RESERVED_KEYS.has(key)) {
      base[key] = value;
    }
  }
  return base;
}

export function buildTemplateContext(contact: Contact): Record<string, unknown> {
  const customer = buildCustomerContext(contact);
  return { customer, contact: customer };
}
