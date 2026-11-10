export const INVOICE_NUMBER_PREFIX = 'QR';
export const INVOICE_SEQUENCE_NAME = 'invoice_number_seq';

// Invoice numbers are human readable and strictly increasing within a year, e.g. QR-2026-000001.
export function formatInvoiceNumber(year: number, sequence: number | bigint): string {
  const seq = typeof sequence === 'bigint' ? sequence : BigInt(Math.max(0, Math.floor(sequence)));
  if (seq < 0n) {
    throw new Error('Invoice sequence must be non negative');
  }
  return `${INVOICE_NUMBER_PREFIX}-${year}-${seq.toString().padStart(6, '0')}`;
}

export function parseInvoiceNumber(value: string): { year: number; sequence: number } | null {
  const match = /^QR-(\d{4})-(\d{6,})$/.exec(value);
  if (!match) {
    return null;
  }
  return { year: Number(match[1]), sequence: Number(match[2]) };
}
