// Currencies whose minor unit is not hundredths. Everything else is treated as two decimals,
// which covers every currency Meta commerce supports for WhatsApp today.
const MINOR_EXPONENT: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  VND: 0,
  CLP: 0,
  ISK: 0,
  BHD: 3,
  KWD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
};

export function minorExponent(currency: string): number {
  return MINOR_EXPONENT[currency.toUpperCase()] ?? 2;
}

// Parses a decimal string such as "19.9" or "1999.00" into integer minor units without going
// through floating point, so 0.29 never turns into 28 paise.
export function toMinorUnits(
  value: string | number | null | undefined,
  currency: string,
): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const text = typeof value === 'number' ? value.toFixed(minorExponent(currency)) : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    return null;
  }
  const exponent = minorExponent(currency);
  const fraction = (match[3] ?? '').padEnd(exponent, '0');
  const kept = fraction.slice(0, exponent);
  // Digits beyond the minor unit are rounded half up on the first dropped digit.
  const roundUp = fraction.length > exponent && Number(fraction[exponent]) >= 5 ? 1 : 0;
  const magnitude = Number(match[2]) * 10 ** exponent + Number(kept || '0') + roundUp;
  return match[1] === '-' ? -magnitude : magnitude;
}

// Meta expects prices as "<amount with minor digits> <ISO currency>", for example "1999.00 INR".
export function formatMetaPrice(minor: number, currency: string): string {
  const exponent = minorExponent(currency);
  const code = currency.toUpperCase();
  const negative = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  if (exponent === 0) {
    return `${negative ? '-' : ''}${abs} ${code}`;
  }
  const divisor = 10 ** exponent;
  const major = Math.floor(abs / divisor);
  const fraction = String(abs % divisor).padStart(exponent, '0');
  return `${negative ? '-' : ''}${major}.${fraction} ${code}`;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size < 1) {
    throw new Error('Chunk size must be at least 1');
  }
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
