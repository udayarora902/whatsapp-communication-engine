import { InvoiceStatus } from '@prisma/client';
import { computeGst, percentOf, platformState } from './gst';
import { escapeHtml, formatMinor, renderInvoiceHtml } from './invoice-html';
import { buildPlanInvoiceLines } from './invoice-lines';
import { computeProrationCredit } from './proration';

const plan = {
  key: 'growth',
  name: 'Growth',
  amountMinor: 999900,
  billingInterval: 'MONTHLY' as const,
};

describe('GST', () => {
  it('splits 18 percent into CGST and SGST for the platform state', () => {
    const result = computeGst(299900, { currency: 'INR', buyerState: 'KA', platformState: 'KA' });
    expect(result.lines).toEqual([
      { code: 'CGST', rateBasisPoints: 900, amountMinor: 26991 },
      { code: 'SGST', rateBasisPoints: 900, amountMinor: 26991 },
    ]);
    expect(result.taxMinor).toBe(53982);
    expect(result.intraState).toBe(true);
  });

  it('charges IGST for another state and defaults a missing state to the platform state', () => {
    const inter = computeGst(2999, { currency: 'INR', buyerState: 'mh', platformState: 'KA' });
    expect(inter.lines).toEqual([{ code: 'IGST', rateBasisPoints: 1800, amountMinor: 540 }]);
    expect(inter.placeOfSupply).toBe('MH');
    const missing = computeGst(2999, { currency: 'INR', buyerState: null, platformState: 'KA' });
    expect(missing.lines.map((l) => l.code)).toEqual(['CGST', 'SGST']);
    expect(missing.taxMinor).toBe(270 * 2);
  });

  it('skips non INR currencies and zero subtotals', () => {
    expect(computeGst(1000, { currency: 'USD', platformState: 'KA' }).taxMinor).toBe(0);
    expect(computeGst(0, { currency: 'INR', platformState: 'KA' }).applies).toBe(false);
  });

  it('rounds half up in integer minor units and reads PLATFORM_STATE', () => {
    expect(percentOf(5, 900)).toBe(0);
    expect(percentOf(50, 900)).toBe(5);
    expect(platformState({ PLATFORM_STATE: 'mh' })).toBe('MH');
    expect(platformState({ PLATFORM_STATE: 'bad-value' })).toBe('KA');
    expect(platformState({})).toBe('KA');
  });
});

describe('proration', () => {
  const periodStart = new Date('2026-11-01T00:00:00Z');
  const periodEnd = new Date('2026-12-01T00:00:00Z');

  it('credits unused whole days rounded down', () => {
    const credit = computeProrationCredit({
      oldAmountMinor: 2999,
      periodStart,
      periodEnd,
      now: new Date('2026-11-11T12:00:00Z'),
    });
    expect(credit).toEqual({ unusedDays: 19, totalDays: 30, creditMinor: 1899 });
  });

  it('clamps to zero after the period and to the full amount at the start', () => {
    expect(
      computeProrationCredit({ oldAmountMinor: 2999, periodStart, periodEnd, now: periodEnd })
        .creditMinor,
    ).toBe(0);
    expect(
      computeProrationCredit({
        oldAmountMinor: 2999,
        periodStart,
        periodEnd,
        now: new Date('2026-10-01T00:00:00Z'),
      }).creditMinor,
    ).toBe(2999);
  });
});

describe('plan invoice lines', () => {
  it('applies the credit before tax and adds tax lines', () => {
    const totals = buildPlanInvoiceLines(
      plan,
      { amountMinor: 1899, description: 'Unused Starter' },
      { currency: 'INR', buyerState: 'TN', buyerGstin: '33ABCDE1234F1Z5', platformState: 'KA' },
    );
    expect(totals.subtotalMinor).toBe(998001);
    expect(totals.taxMinor).toBe(179640);
    expect(totals.totalMinor).toBe(998001 + 179640);
    expect(totals.lineItems.map((l) => [l.type, l.amountMinor])).toEqual([
      ['plan_fee', 999900],
      ['proration_credit', -1899],
      ['tax', 179640],
    ]);
    expect(totals.lineItems[2]).toMatchObject({ taxCode: 'IGST', buyerGstin: '33ABCDE1234F1Z5' });
  });

  it('never lets a credit push the subtotal below zero', () => {
    const totals = buildPlanInvoiceLines(
      { ...plan, amountMinor: 1000 },
      { amountMinor: 5000, description: 'credit' },
      { currency: 'INR', platformState: 'KA' },
    );
    expect(totals).toMatchObject({ subtotalMinor: 0, taxMinor: 0, totalMinor: 0 });
  });
});

describe('invoice html', () => {
  it('escapes tenant strings and formats minor units', () => {
    expect(escapeHtml('<b>"x"&\'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/b&gt;');
    expect(formatMinor(123456, 'INR')).toBe('INR 1,234.56');
    expect(formatMinor(-5, 'INR')).toBe('-INR 0.05');
    const html = renderInvoiceHtml({
      invoice: {
        id: 'i',
        organizationId: 'o',
        number: 'QR-2026-000001',
        status: InvoiceStatus.OPEN,
        currency: 'INR',
        subtotalMinor: 100,
        taxMinor: 18,
        totalMinor: 118,
        lineItems: [],
        periodStart: new Date(0),
        periodEnd: new Date(0),
        dueAt: null,
        paidAt: null,
        externalInvoiceId: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
      lineItems: [
        {
          type: 'plan_fee',
          description: 'Plan',
          quantity: 1,
          unitAmountMinor: 100,
          amountMinor: 100,
        },
        {
          type: 'tax',
          description: 'IGST @ 18%',
          quantity: 1,
          unitAmountMinor: 18,
          amountMinor: 18,
        },
      ],
      seller: { name: 'WhatsApp Communication Engine', state: 'KA' },
      buyer: { name: '<script>alert(1)</script>', gstin: '33ABCDE1234F1Z5' },
    });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('IGST @ 18%');
    expect(html).toContain('INR 1.18');
  });
});
