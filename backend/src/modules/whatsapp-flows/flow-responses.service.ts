import { Injectable } from '@nestjs/common';
import { FlowResponse, Prisma } from '@prisma/client';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { csvLine, CsvValue } from '../analytics/csv';
import { flattenFlowResponse } from './core/flow-definition';
import { FlowResponsesExportQueryDto, FlowResponsesQueryDto } from './dto/whatsapp-flows.dto';

const EXPORT_BATCH = 500;
const EXPORT_MAX_ROWS = 50_000;
const FIXED_COLUMNS = ['responseId', 'receivedAt', 'contactId', 'phone', 'conversationId'];

@Injectable()
export class FlowResponsesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    organizationId: string,
    flowId: string,
    query: FlowResponsesQueryDto,
  ): Promise<Paginated<FlowResponse>> {
    await this.assertFlow(organizationId, flowId);
    const where = this.where(organizationId, flowId, query);
    const [items, total] = await Promise.all([
      this.prisma.flowResponse.findMany({
        where,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.flowResponse.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  // Builds the CSV in cursor batches. Columns are the fixed ones plus every response field seen,
  // sorted by name because jsonb does not keep key order; values go through the analytics escaper
  // which neutralizes formulas.
  async exportCsv(
    organizationId: string,
    flowId: string,
    query: FlowResponsesExportQueryDto,
  ): Promise<{ filename: string; content: string }> {
    const flow = await this.assertFlow(organizationId, flowId);
    const where = this.where(organizationId, flowId, query);
    const rows: Array<{ fixed: CsvValue[]; fields: Record<string, unknown> }> = [];
    const fieldNames: string[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    while (rows.length < EXPORT_MAX_ROWS) {
      const batch = await this.prisma.flowResponse.findMany({
        where,
        orderBy: { id: 'asc' },
        take: EXPORT_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (batch.length === 0) {
        break;
      }
      const phones = await this.phones(
        organizationId,
        batch.map((r) => r.contactId),
      );
      for (const response of batch) {
        const fields = flattenFlowResponse((response.response ?? {}) as Record<string, unknown>);
        Object.keys(fields).forEach((name) => {
          if (!seen.has(name)) {
            seen.add(name);
            fieldNames.push(name);
          }
        });
        rows.push({
          fixed: [
            response.id,
            response.receivedAt,
            response.contactId,
            phones.get(response.contactId) ?? null,
            response.conversationId,
          ],
          fields,
        });
      }
      cursor = batch[batch.length - 1].id;
    }
    fieldNames.sort();
    const lines = [csvLine([...FIXED_COLUMNS, ...fieldNames])];
    for (const row of rows) {
      const values = fieldNames.map((name) => toCsvValue(row.fields[name]));
      lines.push(csvLine([...row.fixed, ...values]));
    }
    const safeName = flow.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'flow';
    return { filename: `${safeName}-responses.csv`, content: lines.join('') };
  }

  private where(
    organizationId: string,
    flowId: string,
    range: { from?: Date; to?: Date },
  ): Prisma.FlowResponseWhereInput {
    return {
      organizationId,
      flowId,
      receivedAt: range.from || range.to ? { gte: range.from, lt: range.to } : undefined,
    };
  }

  private async assertFlow(organizationId: string, flowId: string) {
    const flow = await this.prisma.whatsAppFlow.findFirst({
      where: { id: flowId, organizationId },
      select: { id: true, name: true },
    });
    if (!flow) {
      throw new NotFoundDomainError('WhatsApp flow', flowId);
    }
    return flow;
  }

  private async phones(organizationId: string, contactIds: string[]): Promise<Map<string, string>> {
    const contacts = await this.prisma.contact.findMany({
      where: { organizationId, id: { in: Array.from(new Set(contactIds)) } },
      select: { id: true, phoneE164: true },
    });
    return new Map(contacts.map((c) => [c.id, c.phoneE164]));
  }
}

function toCsvValue(value: unknown): CsvValue {
  if (Array.isArray(value)) {
    return value.join('; ');
  }
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === 'object' ? JSON.stringify(value) : (value as CsvValue);
}
