// Indian GST on SaaS subscriptions is 18 percent. Supplies inside the platform's own state split it
// into 9 percent CGST plus 9 percent SGST; supplies to another state carry 18 percent IGST.
export const GST_RATE_BASIS_POINTS = 1800;
export const DEFAULT_PLATFORM_STATE = 'KA';

export type GstCode = 'CGST' | 'SGST' | 'IGST';

export interface GstLine {
  code: GstCode;
  rateBasisPoints: number;
  amountMinor: number;
}

export interface GstContext {
  currency: string;
  buyerState?: string | null;
  buyerGstin?: string | null;
  platformState: string;
}

export interface GstResult {
  applies: boolean;
  intraState: boolean;
  placeOfSupply: string;
  lines: GstLine[];
  taxMinor: number;
}

// Read inside billing so the shared configuration module stays untouched.
export function platformState(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.PLATFORM_STATE?.trim().toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) ? value : DEFAULT_PLATFORM_STATE;
}

// Integer minor units with half up rounding per tax line, so the invoice total always equals
// subtotal plus the sum of the printed tax lines.
export function percentOf(amountMinor: number, basisPoints: number): number {
  return Math.round((amountMinor * basisPoints) / 10000);
}

export function computeGst(subtotalMinor: number, context: GstContext): GstResult {
  const buyerState = context.buyerState?.trim().toUpperCase() || context.platformState;
  const intraState = buyerState === context.platformState;
  if (context.currency.toUpperCase() !== 'INR' || subtotalMinor <= 0) {
    return { applies: false, intraState, placeOfSupply: buyerState, lines: [], taxMinor: 0 };
  }
  const half = GST_RATE_BASIS_POINTS / 2;
  const lines: GstLine[] = intraState
    ? [
        { code: 'CGST', rateBasisPoints: half, amountMinor: percentOf(subtotalMinor, half) },
        { code: 'SGST', rateBasisPoints: half, amountMinor: percentOf(subtotalMinor, half) },
      ]
    : [
        {
          code: 'IGST',
          rateBasisPoints: GST_RATE_BASIS_POINTS,
          amountMinor: percentOf(subtotalMinor, GST_RATE_BASIS_POINTS),
        },
      ];
  return {
    applies: true,
    intraState,
    placeOfSupply: buyerState,
    lines,
    taxMinor: lines.reduce((sum, line) => sum + line.amountMinor, 0),
  };
}
