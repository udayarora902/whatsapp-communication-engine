import { Injectable } from '@nestjs/common';
import { InvoiceStatus, Prisma, SubscriptionStatus, UsageMeter } from '@prisma/client';
import { paginate, Paginated } from '../../../common/dto/pagination.dto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithoutTenant } from '../../../infra/tenancy/tenant-context';
import { currentPeriodKey, parsePeriodKey } from '../../billing/billing-periods';
import { PLAN_KEYS, readPlanLimits } from '../../billing/plans.catalog';
import { ALL_METERS, MeterSummary } from '../../billing/usage.service';
import { meterLimit, usagePercentage } from '../../billing/usage-limits';
import { AgencyBillingQueryDto } from './agency.dto';
import { AgencyService } from './agency.service';

export interface InvoiceTotals {
  currency: string;
  openCount: number;
  openMinor: number;
  paidCount: number;
  paidMinor: number;
}

export interface ClientBillingView {
  id: string;
  name: string;
  isActive: boolean;
  subscription: {
    status: SubscriptionStatus;
    planKey: string;
    planName: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  usage: Record<UsageMeter, MeterSummary>;
  invoices: InvoiceTotals[];
}

export interface AgencyBillingView extends Paginated<ClientBillingView> {
  period: string;
  totals: {
    clients: number;
    subscriptionsByStatus: Partial<Record<SubscriptionStatus, number>>;
    usage: Record<UsageMeter, number>;
    invoices: InvoiceTotals[];
  };
}

const INVOICE_STATUSES = [InvoiceStatus.OPEN, InvoiceStatus.PAID];

// Read only billing roll up for an agency. Every figure comes from grouped queries over all client
// ids (one per table), never one query per client. The agency tenant context cannot see client
// rows under row level security, so the reads run outside it after the agency check.
@Injectable()
export class AgencyBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agency: AgencyService,
  ) {}

  async overview(agencyId: string, query: AgencyBillingQueryDto): Promise<AgencyBillingView> {
    await this.agency.assertAgency(agencyId);
    const range = parsePeriodKey(query.period ?? currentPeriodKey());
    return runWithoutTenant(async () => {
      const clientWhere = { parentOrganizationId: agencyId, deletedAt: null };
      const ofClients = { organization: clientWhere };
      const invoiceWhere: Prisma.InvoiceWhereInput = {
        ...ofClients,
        status: { in: INVOICE_STATUSES },
        periodStart: { gte: range.start, lt: range.end },
      };
      const [clients, total, statuses, usageAll, invoicesAll] = await Promise.all([
        this.prisma.organization.findMany({
          where: clientWhere,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: query.skip,
          take: query.pageSize,
          select: {
            id: true,
            name: true,
            isActive: true,
            subscription: {
              select: {
                status: true,
                currentPeriodEnd: true,
                cancelAtPeriodEnd: true,
                plan: { select: { key: true, name: true, limits: true } },
              },
            },
          },
        }),
        this.prisma.organization.count({ where: clientWhere }),
        this.prisma.subscription.groupBy({ by: ['status'], where: ofClients, _count: true }),
        this.prisma.usageLedgerEntry.groupBy({
          by: ['meter'],
          where: { ...ofClients, periodKey: range.key },
          _sum: { quantity: true },
        }),
        this.prisma.invoice.groupBy({
          by: ['currency', 'status'],
          where: invoiceWhere,
          _sum: { totalMinor: true },
          _count: true,
        }),
      ]);
      const ids = clients.map((c) => c.id);
      const [usageRows, invoiceRows] = await Promise.all([
        this.prisma.usageLedgerEntry.groupBy({
          by: ['organizationId', 'meter'],
          where: { organizationId: { in: ids }, periodKey: range.key },
          _sum: { quantity: true },
        }),
        this.prisma.invoice.groupBy({
          by: ['organizationId', 'currency', 'status'],
          where: { ...invoiceWhere, organizationId: { in: ids } },
          _sum: { totalMinor: true },
          _count: true,
        }),
      ]);
      const used = new Map(
        usageRows.map((r) => [`${r.organizationId}:${r.meter}`, r._sum.quantity ?? 0]),
      );
      const items = clients.map((client): ClientBillingView => {
        const plan = client.subscription?.plan;
        const limits = plan ? readPlanLimits(plan.limits) : null;
        const usage = {} as Record<UsageMeter, MeterSummary>;
        for (const meter of ALL_METERS) {
          const total = used.get(`${client.id}:${meter}`) ?? 0;
          const limit =
            !limits || plan?.key === PLAN_KEYS.ENTERPRISE ? null : meterLimit(limits, meter);
          usage[meter] = { total, limit, percentage: usagePercentage(total, limit) };
        }
        const sub = client.subscription;
        return {
          id: client.id,
          name: client.name,
          isActive: client.isActive,
          subscription: sub
            ? {
                status: sub.status,
                planKey: sub.plan.key,
                planName: sub.plan.name,
                currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
                cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
              }
            : null,
          usage,
          invoices: foldInvoices(invoiceRows.filter((r) => r.organizationId === client.id)),
        };
      });
      const usageTotals = {} as Record<UsageMeter, number>;
      for (const meter of ALL_METERS) {
        usageTotals[meter] = usageAll.find((r) => r.meter === meter)?._sum.quantity ?? 0;
      }
      return {
        period: range.key,
        ...paginate(items, total, query),
        totals: {
          clients: total,
          subscriptionsByStatus: Object.fromEntries(statuses.map((s) => [s.status, s._count])),
          usage: usageTotals,
          invoices: foldInvoices(invoicesAll),
        },
      };
    });
  }
}

interface InvoiceGroup {
  currency: string;
  status: InvoiceStatus;
  _sum: { totalMinor: number | null };
  _count: number;
}

// Amounts are kept per currency because the agency's clients may be billed in different ones.
function foldInvoices(rows: InvoiceGroup[]): InvoiceTotals[] {
  const byCurrency = new Map<string, InvoiceTotals>();
  for (const row of rows) {
    const entry = byCurrency.get(row.currency) ?? {
      currency: row.currency,
      openCount: 0,
      openMinor: 0,
      paidCount: 0,
      paidMinor: 0,
    };
    const amount = row._sum.totalMinor ?? 0;
    if (row.status === InvoiceStatus.OPEN) {
      entry.openCount += row._count;
      entry.openMinor += amount;
    } else {
      entry.paidCount += row._count;
      entry.paidMinor += amount;
    }
    byCurrency.set(row.currency, entry);
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}
