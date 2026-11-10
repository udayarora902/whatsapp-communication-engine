import { Injectable } from '@nestjs/common';
import { Message, Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ListMessagesQueryDto } from './dto/messages.dto';
import { utcTimestamp } from './sql-time';

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

@Injectable()
export class MessagesQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string, query: ListMessagesQueryDto): Promise<CursorPage<Message>> {
    if (query.q && query.q.trim().length > 0) {
      return this.search(organizationId, query, query.q.trim());
    }
    const where: Prisma.MessageWhereInput = {
      organizationId,
      conversationId: query.conversationId,
      contactId: query.contactId,
      status: query.status,
      direction: query.direction,
      type: query.type,
      createdAt: query.from || query.to ? { gte: query.from, lt: query.to } : undefined,
    };
    const rows = await this.prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    return toPage(rows, query.limit);
  }

  async get(organizationId: string, messageId: string) {
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, organizationId },
      include: { events: { orderBy: { occurredAt: 'asc' } } },
    });
    if (!message) {
      throw new NotFoundDomainError('Message', messageId);
    }
    return message;
  }

  // Full text search with the 'simple' configuration so it works for any language without
  // stemming surprises. Keyset pagination on (createdAt, id) keeps the same cursor contract as the
  // Prisma path; the cursor row is looked up inside the tenant so foreign ids match nothing.
  private async search(
    organizationId: string,
    query: ListMessagesQueryDto,
    q: string,
  ): Promise<CursorPage<Message>> {
    const filters: Prisma.Sql[] = [
      Prisma.sql`m."organizationId" = ${organizationId}::uuid`,
      Prisma.sql`m."body" IS NOT NULL`,
      Prisma.sql`to_tsvector('simple', m."body") @@ plainto_tsquery('simple', ${q})`,
    ];
    if (query.conversationId) {
      filters.push(Prisma.sql`m."conversationId" = ${query.conversationId}::uuid`);
    }
    if (query.contactId) {
      filters.push(Prisma.sql`m."contactId" = ${query.contactId}::uuid`);
    }
    if (query.status) {
      filters.push(Prisma.sql`m."status" = ${query.status}::"MessageStatus"`);
    }
    if (query.direction) {
      filters.push(Prisma.sql`m."direction" = ${query.direction}::"MessageDirection"`);
    }
    if (query.type) {
      filters.push(Prisma.sql`m."type" = ${query.type}::"MessageType"`);
    }
    if (query.from) {
      filters.push(Prisma.sql`m."createdAt" >= ${utcTimestamp(query.from)}`);
    }
    if (query.to) {
      filters.push(Prisma.sql`m."createdAt" < ${utcTimestamp(query.to)}`);
    }
    if (query.cursor) {
      filters.push(Prisma.sql`(m."createdAt", m."id") < (
        SELECT c."createdAt", c."id" FROM "messages" c
        WHERE c."id" = ${query.cursor}::uuid AND c."organizationId" = ${organizationId}::uuid
      )`);
    }
    const ids = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT m."id" FROM "messages" m
      WHERE ${Prisma.join(filters, ' AND ')}
      ORDER BY m."createdAt" DESC, m."id" DESC
      LIMIT ${query.limit + 1}`);
    if (ids.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }
    const rows = await this.prisma.message.findMany({
      where: { organizationId, id: { in: ids.map((r) => r.id) } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = ids.map((r) => byId.get(r.id)).filter((r): r is Message => Boolean(r));
    return toPage(ordered, query.limit);
  }
}

function toPage(rows: Message[], limit: number): CursorPage<Message> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null, hasMore };
}
