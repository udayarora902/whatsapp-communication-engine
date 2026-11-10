import { Injectable } from '@nestjs/common';
import { MessageDirection, OptInStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AnalyticsAgentsService } from './analytics-agents.service';
import { AnalyticsCampaignsService } from './analytics-campaigns.service';
import { AnalyticsRange, OverviewReport } from './analytics.types';
import {
  countsByKey,
  messageRates,
  ratio,
  revenueByCurrency,
  sumCounts,
  toNumber,
} from './overview.aggregation';
import { conversationMediansSql, ConversationMediansRow } from './sql/conversations.sql';
import { revenueByCurrencySql, RevenueSqlRow } from './sql/revenue.sql';

@Injectable()
export class AnalyticsOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly campaignsService: AnalyticsCampaignsService,
    private readonly agentsService: AnalyticsAgentsService,
  ) {}

  async overview(organizationId: string, range: AnalyticsRange): Promise<OverviewReport> {
    const [contacts, conversations, messages, campaigns, agents, ai, automations, revenue] =
      await Promise.all([
        this.contacts(organizationId, range),
        this.conversations(organizationId, range),
        this.messages(organizationId, range),
        this.campaigns(organizationId, range),
        this.agentsService.agents(organizationId, range),
        this.ai(organizationId, range),
        this.automations(organizationId, range),
        this.revenue(organizationId, range),
      ]);
    return {
      range: {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        channelId: range.channelId ?? null,
      },
      contacts,
      conversations,
      messages,
      campaigns,
      agents,
      ai,
      automations,
      revenue,
    };
  }

  private between(range: AnalyticsRange) {
    return { gte: range.from, lt: range.to };
  }

  private async contacts(organizationId: string, range: AnalyticsRange) {
    const base: Prisma.ContactWhereInput = { organizationId, deletedAt: null };
    const [total, created, active, optedOut] = await Promise.all([
      this.prisma.contact.count({ where: base }),
      this.prisma.contact.count({ where: { ...base, createdAt: this.between(range) } }),
      this.prisma.contact.count({ where: { ...base, lastMessageAt: this.between(range) } }),
      this.prisma.contact.count({ where: { ...base, optInStatus: OptInStatus.OPTED_OUT } }),
    ]);
    return { total, new: created, active, optedOut };
  }

  private async conversations(organizationId: string, range: AnalyticsRange) {
    const where: Prisma.ConversationWhereInput = {
      organizationId,
      createdAt: this.between(range),
      ...(range.channelId ? { channelId: range.channelId } : {}),
    };
    const [grouped, medians] = await Promise.all([
      this.prisma.conversation.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.$queryRaw<ConversationMediansRow[]>(
        conversationMediansSql(organizationId, range),
      ),
    ]);
    const byStatus = countsByKey(grouped.map((g) => ({ key: g.status, count: g._count._all })));
    const m = medians[0];
    return {
      total: sumCounts(byStatus, Object.keys(byStatus)),
      open: sumCounts(byStatus, ['OPEN', 'PENDING', 'SNOOZED']),
      resolved: sumCounts(byStatus, ['RESOLVED', 'CLOSED']),
      byStatus,
      medianFirstResponseSeconds:
        m?.medianFirstResponseSeconds == null
          ? null
          : Math.round(toNumber(m.medianFirstResponseSeconds)),
      medianResolutionSeconds:
        m?.medianResolutionSeconds == null ? null : Math.round(toNumber(m.medianResolutionSeconds)),
    };
  }

  private async messages(organizationId: string, range: AnalyticsRange) {
    const where: Prisma.MessageWhereInput = {
      organizationId,
      createdAt: this.between(range),
      ...(range.channelId ? { channelId: range.channelId } : {}),
    };
    const grouped = await this.prisma.message.groupBy({
      by: ['direction', 'status'],
      where,
      _count: { _all: true },
    });
    let inbound = 0;
    let outbound = 0;
    const outboundByStatus: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    for (const g of grouped) {
      const count = g._count._all;
      byStatus[g.status] = (byStatus[g.status] ?? 0) + count;
      if (g.direction === MessageDirection.INBOUND) {
        inbound += count;
      } else {
        outbound += count;
        outboundByStatus[g.status] = (outboundByStatus[g.status] ?? 0) + count;
      }
    }
    return { inbound, outbound, byStatus, ...messageRates(outbound, outboundByStatus) };
  }

  private async campaigns(organizationId: string, range: AnalyticsRange) {
    const rows = await this.campaignsService.campaigns(organizationId, range);
    const totals = rows.reduce(
      (acc, r) => ({
        sent: acc.sent + r.sent,
        delivered: acc.delivered + r.delivered,
        read: acc.read + r.read,
        replied: acc.replied + r.replied,
        attributedRevenue: acc.attributedRevenue + r.attributedRevenue,
      }),
      { sent: 0, delivered: 0, read: 0, replied: 0, attributedRevenue: 0 },
    );
    return { count: rows.length, ...totals, replyRate: ratio(totals.replied, totals.sent) };
  }

  private async ai(organizationId: string, range: AnalyticsRange) {
    const where: Prisma.AiRunWhereInput = { organizationId, createdAt: this.between(range) };
    const [grouped, sums] = await Promise.all([
      this.prisma.aiRun.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.aiRun.aggregate({
        where,
        _sum: { inputTokens: true, outputTokens: true, costMicros: true },
      }),
    ]);
    const byStatus = countsByKey(grouped.map((g) => ({ key: g.status, count: g._count._all })));
    const runs = sumCounts(byStatus, Object.keys(byStatus));
    const completed = byStatus.COMPLETED ?? 0;
    return {
      runs,
      completed,
      escalated: byStatus.ESCALATED ?? 0,
      failed: byStatus.FAILED ?? 0,
      resolutionRate: ratio(completed, runs),
      tokens: (sums._sum.inputTokens ?? 0) + (sums._sum.outputTokens ?? 0),
      costMicros: (sums._sum.costMicros ?? 0n).toString(),
    };
  }

  private async automations(organizationId: string, range: AnalyticsRange) {
    const where: Prisma.WorkflowExecutionWhereInput = {
      organizationId,
      startedAt: this.between(range),
    };
    const [grouped, byWorkflowRaw] = await Promise.all([
      this.prisma.workflowExecution.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.workflowExecution.groupBy({
        by: ['workflowId'],
        where,
        _count: { _all: true },
        orderBy: { _count: { workflowId: 'desc' } },
        take: 10,
      }),
    ]);
    const byStatus = countsByKey(grouped.map((g) => ({ key: g.status, count: g._count._all })));
    const workflows = byWorkflowRaw.length
      ? await this.prisma.workflow.findMany({
          where: { organizationId, id: { in: byWorkflowRaw.map((w) => w.workflowId) } },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(workflows.map((w) => [w.id, w.name]));
    return {
      executions: sumCounts(byStatus, Object.keys(byStatus)),
      completed: byStatus.COMPLETED ?? 0,
      failed: byStatus.FAILED ?? 0,
      byWorkflow: byWorkflowRaw.map((w) => ({
        workflowId: w.workflowId,
        name: names.get(w.workflowId) ?? 'Unknown workflow',
        executions: w._count._all,
      })),
    };
  }

  private async revenue(organizationId: string, range: AnalyticsRange) {
    const rows = await this.prisma.$queryRaw<RevenueSqlRow[]>(
      revenueByCurrencySql(organizationId, range),
    );
    return revenueByCurrency(
      rows.map((r) => ({
        currency: r.currency,
        orders: toNumber(r.orders),
        amount: toNumber(r.amount),
      })),
    );
  }
}
