import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { ValidationDomainError } from '../errors/domain.errors';

export function normalizePhone(raw: string, defaultCountry = 'IN'): string {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  const withPlus = cleaned.startsWith('+') || cleaned.startsWith('00') ? cleaned : `+${cleaned}`;
  let parsed = parsePhoneNumberFromString(withPlus);
  if (!parsed || !parsed.isValid()) {
    parsed = parsePhoneNumberFromString(cleaned, defaultCountry as never);
  }
  if (!parsed || !parsed.isValid()) {
    throw new ValidationDomainError(`Invalid phone number: ${raw}`);
  }
  return parsed.number;
}

export function tryNormalizePhone(raw: string, defaultCountry = 'IN'): string | null {
  try {
    return normalizePhone(raw, defaultCountry);
  } catch {
    return null;
  }
}

export function toWaId(phoneE164: string): string {
  return phoneE164.replace('+', '');
}
