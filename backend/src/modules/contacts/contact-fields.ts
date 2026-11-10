import { UpdateContactDto } from './dto/contacts.dto';

// Plain scalar columns that create and update accept verbatim from the request body.
export const UPDATABLE_FIELDS = [
  'email',
  'firstName',
  'lastName',
  'fullName',
  'externalId',
  'source',
  'locale',
  'timezone',
  'city',
  'country',
] as const;

export function joinName(first?: string | null, last?: string | null): string | undefined {
  const joined = [first, last].filter((p) => p && p.trim().length > 0).join(' ');
  return joined.length > 0 ? joined : undefined;
}

export function pickFields(
  dto: UpdateContactDto,
): Partial<Record<(typeof UPDATABLE_FIELDS)[number], string | undefined>> {
  const out: Partial<Record<(typeof UPDATABLE_FIELDS)[number], string | undefined>> = {};
  for (const field of UPDATABLE_FIELDS) {
    if (dto[field] !== undefined) {
      out[field] = dto[field];
    }
  }
  return out;
}
