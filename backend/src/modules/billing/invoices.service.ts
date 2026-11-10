import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { BillingInterval, Invoice, InvoiceStatus, Plan, Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { Paginated, PaginationQueryDto, paginate } from '../../common/dto/pagination.dto';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';
import { addDays } from './billing-periods';
import { formatInvoiceNumber, INVOICE_SEQUENCE_NAME } from './invoice-number';
import { platformState } from './invoicing/gst';
import { renderInvoiceHtml } from './invoicing/invoice-html';
import {
  buildPlanInvoiceLines,
  InvoiceCreditInput,
  InvoiceLineItem,
} from './invoicing/invoice-lines';
import { readBillingSettings } from './org-settings';

export type { InvoiceLineItem } from './invoicing/invoice-lines';

export interface CreatePlanInvoiceInput {
  organizationId: string;
  plan: Plan;
  billingInterval: BillingInterval;
  periodStart: Date;
  periodEnd: Date;
  // Unused value of the previous plan, credited on mid period upgrades.
  credit?: InvoiceCreditInput | null;
}

const INVOICE_DUE_DAYS = 7;

@Injectable()
export class InvoicesService implements OnModuleInit {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // The sequence is created lazily so no migration is needed; IF NOT EXISTS makes concurrent boots safe.
  async onModuleInit(): Promise<void> {
    try {
      await this.prisma.$executeRawUnsafe(
        `CREATE SEQUENCE IF NOT EXISTS ${INVOICE_SEQUENCE_NAME} START 1`,
      );
    } catch (error) {
      this.logger.warn(`Invoice sequence initialisation skipped: ${(error as Error).message}`);
    }
  }

  async nextInvoiceNumber(
    tx: TransactionClient | PrismaService = this.prisma,
    now = new Date(),
  ): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ value: bigint }>>(
      Prisma.sql`SELECT nextval(${INVOICE_SEQUENCE_NAME}::regclass) AS value`,
    );
    return formatInvoiceNumber(now.getUTCFullYear(), rows[0]?.value ?? 0n);
  }

  // Invoices are born DRAFT and immediately opened so the status history is consistent with
  // provider-generated invoices that may stay DRAFT while line items are collected.
  async createPlanInvoice(input: CreatePlanInvoiceInput, tx?: TransactionClient): Promise<Invoice> {
    const run = async (client: TransactionClient | PrismaService): Promise<Invoice> => {
      const amount =
        input.billingInterval === BillingInterval.ANNUAL
          ? input.plan.priceAnnualMinor
          : input.plan.priceMonthlyMinor;
      const org = await client.organization.findFirst({
        where: { id: input.organizationId },
        select: { settings: true },
      });
      const billing = readBillingSettings(org?.settings);
      const totals = buildPlanInvoiceLines(
        {
          key: input.plan.key,
          name: input.plan.name,
          amountMinor: amount,
          billingInterval: input.billingInterval,
        },
        input.credit ?? null,
        {
          currency: input.plan.currency,
          buyerState: billing.state,
          buyerGstin: billing.gstin,
          platformState: platformState(),
        },
      );
      const draft = await client.invoice.create({
        data: {
          organizationId: input.organizationId,
          number: await this.nextInvoiceNumber(client, input.periodStart),
          status: InvoiceStatus.DRAFT,
          currency: input.plan.currency,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          lineItems: totals.lineItems as unknown as Prisma.InputJsonValue,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          dueAt: addDays(input.periodStart, INVOICE_DUE_DAYS),
        },
      });
      return client.invoice.update({
        where: { id: draft.id },
        data: { status: InvoiceStatus.OPEN },
      });
    };
    return tx ? run(tx) : this.prisma.runInTransaction(run);
  }

  async list(organizationId: string, query: PaginationQueryDto): Promise<Paginated<Invoice>> {
    const where: Prisma.InvoiceWhereInput = { organizationId };
    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async get(organizationId: string, invoiceId: string): Promise<Invoice> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId },
    });
    if (!invoice) {
      throw new NotFoundDomainError('Invoice', invoiceId);
    }
    return invoice;
  }

  async findByReference(
    organizationId: string | undefined,
    ref: { invoiceId?: string; externalInvoiceId?: string },
  ): Promise<Invoice | null> {
    const or: Prisma.InvoiceWhereInput[] = [];
    if (ref.invoiceId) {
      or.push({ id: ref.invoiceId });
    }
    if (ref.externalInvoiceId) {
      or.push({ externalInvoiceId: ref.externalInvoiceId });
    }
    if (or.length === 0) {
      return null;
    }
    return this.prisma.invoice.findFirst({ where: { organizationId, OR: or } });
  }

  async attachExternalId(
    organizationId: string,
    invoiceId: string,
    externalInvoiceId: string,
  ): Promise<void> {
    await this.prisma.invoice.updateMany({
      where: { id: invoiceId, organizationId },
      data: { externalInvoiceId },
    });
  }

  async markPaid(
    organizationId: string,
    invoiceId: string,
    paidAt: Date,
    externalInvoiceId?: string,
  ): Promise<Invoice> {
    await this.prisma.invoice.updateMany({
      where: { id: invoiceId, organizationId, status: { not: InvoiceStatus.PAID } },
      data: { status: InvoiceStatus.PAID, paidAt, externalInvoiceId },
    });
    return this.get(organizationId, invoiceId);
  }

  async hasPaidInvoice(organizationId: string): Promise<boolean> {
    const count = await this.prisma.invoice.count({
      where: { organizationId, status: InvoiceStatus.PAID },
    });
    return count > 0;
  }

  async renderHtml(organizationId: string, invoiceId: string): Promise<string> {
    const invoice = await this.get(organizationId, invoiceId);
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { name: true, settings: true },
    });
    const billing = readBillingSettings(org?.settings);
    return renderInvoiceHtml({
      invoice,
      lineItems: this.readLineItems(invoice),
      seller: {
        name: process.env.PLATFORM_LEGAL_NAME ?? 'WhatsApp Communication Engine',
        gstin: process.env.PLATFORM_GSTIN ?? null,
        state: platformState(),
      },
      buyer: { name: org?.name ?? '', gstin: billing.gstin, state: billing.state },
    });
  }

  readLineItems(invoice: Invoice): InvoiceLineItem[] {
    return Array.isArray(invoice.lineItems)
      ? (invoice.lineItems as unknown as InvoiceLineItem[])
      : [];
  }
}
