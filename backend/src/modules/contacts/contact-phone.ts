import { normalizePhone, toWaId } from '../../common/utils/phone';

// The shared parser only treats a leading + as international. Spreadsheets, CRMs and agents often
// type the 00 international prefix instead, so contacts rewrite it to + before parsing. Dots are
// common separators in European numbers and are stripped alongside spaces, dashes and brackets.
export function toInternationalForm(raw: string): string {
  const cleaned = raw.trim().replace(/[\s().-]/g, '');
  if (cleaned.startsWith('+00')) {
    return `+${cleaned.slice(3)}`;
  }
  return cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : cleaned;
}

export function normalizeContactPhone(raw: string, defaultCountry = 'IN'): string {
  return normalizePhone(toInternationalForm(raw), defaultCountry);
}

export function tryNormalizeContactPhone(raw: string, defaultCountry = 'IN'): string | null {
  try {
    return normalizeContactPhone(raw, defaultCountry);
  } catch {
    return null;
  }
}

export { toWaId };
