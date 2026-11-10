import { BillingInterval } from '@prisma/client';
import { computeGst, GstCode, GstContext } from './gst';

export interface InvoiceLineItem {
  type: 'plan_fee' | 'adjustment' | 'proration_credit' | 'tax';
  description: string;
  planKey?: string;
  billingInterval?: BillingInterval;
  quantity: number;
  unitAmountMinor: number;
  amountMinor: number;
  taxCode?: GstCode;
  rateBasisPoints?: number;
  placeOfSupply?: string;
  buyerGstin?: string;
}

export interface InvoicePlanInput {
  key: string;
  name: string;
  amountMinor: number;
  billingInterval: BillingInterval;
}

export interface InvoiceCreditInput {
  amountMinor: number;
  description: string;
}

export interface InvoiceTotals {
  lineItems: InvoiceLineItem[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}

// Subtotal is the plan fee less any proration credit (never negative); GST is charged on the
// subtotal and appended as separate tax lines.
export function buildPlanInvoiceLines(
  plan: InvoicePlanInput,
  credit: InvoiceCreditInput | null,
  tax: GstContext,
): InvoiceTotals {
  const lineItems: InvoiceLineItem[] = [
    {
      type: 'plan_fee',
      description: `${plan.name} plan (${plan.billingInterval.toLowerCase()})`,
      planKey: plan.key,
      billingInterval: plan.billingInterval,
      quantity: 1,
      unitAmountMinor: plan.amountMinor,
      amountMinor: plan.amountMinor,
    },
  ];
  const creditMinor = credit ? Math.min(Math.max(0, credit.amountMinor), plan.amountMinor) : 0;
  if (credit && creditMinor > 0) {
    lineItems.push({
      type: 'proration_credit',
      description: credit.description,
      quantity: 1,
      unitAmountMinor: -creditMinor,
      amountMinor: -creditMinor,
    });
  }
  const subtotalMinor = plan.amountMinor - creditMinor;
  const gst = computeGst(subtotalMinor, tax);
  for (const line of gst.lines) {
    lineItems.push({
      type: 'tax',
      description: `${line.code} @ ${line.rateBasisPoints / 100}%`,
      quantity: 1,
      unitAmountMinor: line.amountMinor,
      amountMinor: line.amountMinor,
      taxCode: line.code,
      rateBasisPoints: line.rateBasisPoints,
      placeOfSupply: gst.placeOfSupply,
      ...(tax.buyerGstin ? { buyerGstin: tax.buyerGstin } : {}),
    });
  }
  return {
    lineItems,
    subtotalMinor,
    taxMinor: gst.taxMinor,
    totalMinor: subtotalMinor + gst.taxMinor,
  };
}
