import { Invoice } from '@prisma/client';
import { InvoiceLineItem } from './invoice-lines';

export interface InvoiceParty {
  name: string;
  gstin?: string | null;
  state?: string | null;
}

export interface InvoiceHtmlInput {
  invoice: Invoice;
  lineItems: InvoiceLineItem[];
  seller: InvoiceParty;
  buyer: InvoiceParty;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMinor(amountMinor: number, currency: string): string {
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, '0');
  return `${sign}${escapeHtml(currency)} ${major.toLocaleString('en-IN')}.${minor}`;
}

function date(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : '';
}

function party(label: string, p: InvoiceParty): string {
  const lines = [`<strong>${escapeHtml(p.name)}</strong>`];
  if (p.gstin) lines.push(`GSTIN: ${escapeHtml(p.gstin)}`);
  if (p.state) lines.push(`State: ${escapeHtml(p.state)}`);
  return `<div class="party"><h3>${label}</h3><p>${lines.join('<br>')}</p></div>`;
}

// Self contained printable page. Every tenant supplied string is escaped because the organization
// name and GSTIN come from user input.
export function renderInvoiceHtml(input: InvoiceHtmlInput): string {
  const { invoice, lineItems } = input;
  const rows = lineItems
    .filter((li) => li.type !== 'tax')
    .map(
      (li) =>
        `<tr><td>${escapeHtml(li.description)}</td><td class="n">${li.quantity}</td>` +
        `<td class="n">${formatMinor(li.amountMinor, invoice.currency)}</td></tr>`,
    )
    .join('');
  const taxRows = lineItems
    .filter((li) => li.type === 'tax')
    .map(
      (li) =>
        `<tr><td colspan="2">${escapeHtml(li.description)}</td>` +
        `<td class="n">${formatMinor(li.amountMinor, invoice.currency)}</td></tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Invoice ${escapeHtml(invoice.number)}</title>
<style>
body{font-family:Helvetica,Arial,sans-serif;color:#111;margin:40px;max-width:800px}
h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:24px}
th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}.n{text-align:right}
.parties{display:flex;justify-content:space-between;margin-top:24px}.total td{font-weight:bold}
@media print{body{margin:0}}
</style></head><body>
<h1>Tax Invoice</h1>
<p>Invoice ${escapeHtml(invoice.number)} &middot; Status ${escapeHtml(invoice.status)}<br>
Issued ${date(invoice.createdAt)} &middot; Due ${date(invoice.dueAt)}<br>
Period ${date(invoice.periodStart)} to ${date(invoice.periodEnd)}</p>
<div class="parties">${party('From', input.seller)}${party('Bill to', input.buyer)}</div>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Amount</th></tr></thead>
<tbody>${rows}
<tr><td colspan="2">Subtotal</td><td class="n">${formatMinor(invoice.subtotalMinor, invoice.currency)}</td></tr>
${taxRows}
<tr class="total"><td colspan="2">Total</td><td class="n">${formatMinor(invoice.totalMinor, invoice.currency)}</td></tr>
</tbody></table>
</body></html>`;
}
