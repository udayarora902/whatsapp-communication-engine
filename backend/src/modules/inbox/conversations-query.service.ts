import { Injectable } from '@nestjs/common';
import { Message, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { ConversationAccessService } from './conversation-access.service';
import {
  CONTACT_SUMMARY_SELECT,
  CompactMessage,
  ConversationSummary,
  USER_SUMMARY_SELECT,
  UserSummary,
  toCompactMessage,
  toConversationSummary,
} from './conversation-presenters';
import { CursorQueryDto, ListConversationsQueryDto } from './dto/conversations.dto';

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

@Injectable()
export class ConversationsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly storage: StorageService,
  ) {}

  async list(
    organizationId: string,
    query: ListConversationsQueryDto,
    principal: AuthPrincipal,
  ): Promise<CursorPage<ConversationSummary>> {
    const where = await this.buildWhere(organizationId, query, principal);
    const rows = await this.prisma.conversation.findMany({
      where,
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        contact: { select: CONTACT_SUMMARY_SELECT },
        team: { select: { id: true, name: true } },
        labels: { include: { label: { select: { id: true, name: true, color: true } } } },
      },
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const [assignees, lastMessages] = await Promise.all([
      this.loadUsers(page.map((c) => c.assigneeId)),
      this.loadLastMessages(
        organizationId,
        page.map((c) => c.id),
      ),
    ]);
    const items = page.map((c) =>
      toConversationSummary(
        c,
        c.assigneeId ? (assignees.get(c.assigneeId) ?? null) : null,
        lastMessages.get(c.id) ?? null,
      ),
    );
    return { items, hasMore, nextCursor: hasMore ? page[page.length - 1].id : null };
  }

  async summary(
    organizationId: string,
    conversationId: string,
  ): Promise<ConversationSummary | null> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
      include: {
        contact: { select: CONTACT_SUMMARY_SELECT },
        team: { select: { id: true, name: true } },
        labels: { include: { label: { select: { id: true, name: true, color: true } } } },
      },
    });
    if (!conversation) {
      return null;
    }
    const [assignees, lastMessages] = await Promise.all([
      this.loadUsers([conversation.assigneeId]),
      this.loadLastMessages(organizationId, [conversation.id]),
    ]);
    return toConversationSummary(
      conversation,
      conversation.assigneeId ? (assignees.get(conversation.assigneeId) ?? null) : null,
      lastMessages.get(conversation.id) ?? null,
    );
  }

  async get(organizationId: string, conversationId: string, principal: AuthPrincipal) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    const conversation = await this.prisma.conversation.findFirstOrThrow({
      where: { id: conversationId, organizationId },
      include: {
        contact: {
          include: {
            tagAssignments: { include: { tag: { select: { id: true, name: true, color: true } } } },
            consents: { orderBy: { recordedAt: 'desc' }, take: 1 },
            _count: { select: { notes: true, conversations: true } },
          },
        },
        team: { select: { id: true, name: true, assignmentStrategy: true } },
        labels: { include: { label: { select: { id: true, name: true, color: true } } } },
        assignments: {
          orderBy: { assignedAt: 'desc' },
          take: 50,
          include: { assignee: { select: USER_SUMMARY_SELECT } },
        },
      },
    });
    const userIds = [
      conversation.assigneeId,
      ...conversation.assignments.map((a) => a.assignedById),
    ];
    const users = await this.loadUsers(userIds);
    const { contact, assignments, labels, ...rest } = conversation;
    const { tagAssignments, consents, _count, ...contactFields } = contact;
    return {
      ...rest,
      assignee: conversation.assigneeId ? (users.get(conversation.assigneeId) ?? null) : null,
      labels: labels.map((l) => l.label),
      contact: {
        ...contactFields,
        tags: tagAssignments.map((t) => t.tag),
        notesCount: _count.notes,
        conversationsCount: _count.conversations,
        consent: {
          status: contact.optInStatus,
          optedInAt: contact.optedInAt,
          optedOutAt: contact.optedOutAt,
          latestRecord: consents[0] ?? null,
        },
      },
      assignments: assignments.map((a) => ({
        ...a,
        assignedBy: a.assignedById ? (users.get(a.assignedById) ?? null) : null,
      })),
    };
  }

  async listMessages(
    organizationId: string,
    conversationId: string,
    query: CursorQueryDto,
    principal: AuthPrincipal,
  ): Promise<CursorPage<CompactMessage & { payload: unknown; mediaUrl: string | null }>> {
    await this.access.requireVisible(organizationId, conversationId, principal);
    const rows = await this.prisma.message.findMany({
      where: { organizationId, conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const items = await Promise.all(
      page.map(async (m) => ({
        ...toCompactMessage(m),
        payload: m.payload,
        mediaUrl: await this.signedUrlFor(organizationId, m),
      })),
    );
    return { items, hasMore, nextCursor: hasMore ? page[page.length - 1].id : null };
  }

  private async signedUrlFor(organizationId: string, message: Message): Promise<string | null> {
    if (!message.mediaKey) {
      return null;
    }
    try {
      this.storage.assertTenantKey(organizationId, message.mediaKey);
      return await this.storage.getSignedUrl(message.mediaKey);
    } catch {
      // A key from another tenant or a storage outage must not break message history.
      return null;
    }
  }

  private async buildWhere(
    organizationId: string,
    query: ListConversationsQueryDto,
    principal: AuthPrincipal,
  ): Promise<Prisma.ConversationWhereInput> {
    const and: Prisma.ConversationWhereInput[] = [];
    const scope = await this.access.scopeFor(principal, organizationId);
    if (scope) {
      and.push(scope);
    }
    const where: Prisma.ConversationWhereInput = {
      organizationId,
      status: query.status && query.status.length > 0 ? { in: query.status } : undefined,
      teamId: query.teamId,
      channelId: query.channelId,
      priority: query.priority,
      aiHandling: query.aiHandling,
      unreadCount: query.unreadOnly ? { gt: 0 } : undefined,
      labels:
        query.labelIds && query.labelIds.length > 0
          ? { some: { labelId: { in: query.labelIds } } }
          : undefined,
    };
    if (query.assigneeId === 'me') {
      where.assigneeId = principal.userId ?? '00000000-0000-0000-0000-000000000000';
    } else if (query.assigneeId === 'unassigned') {
      where.assigneeId = null;
    } else if (query.assigneeId) {
      where.assigneeId = query.assigneeId;
    }
    if (query.lastMessageAfter || query.lastMessageBefore) {
      where.lastMessageAt = { gte: query.lastMessageAfter, lte: query.lastMessageBefore };
    }
    if (query.search) {
      const q = query.search.trim();
      where.contact = {
        OR: [
          { fullName: { contains: q, mode: 'insensitive' } },
          { phoneE164: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
        ],
      };
    }
    return and.length > 0 ? { ...where, AND: and } : where;
  }

  private async loadUsers(
    ids: Array<string | null | undefined>,
  ): Promise<Map<string, UserSummary>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) {
      return new Map();
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: USER_SUMMARY_SELECT,
    });
    return new Map(users.map((u) => [u.id, u]));
  }

  // One DISTINCT ON query returns the newest message per conversation for the whole page.
  private async loadLastMessages(
    organizationId: string,
    conversationIds: string[],
  ): Promise<Map<string, CompactMessage>> {
    if (conversationIds.length === 0) {
      return new Map();
    }
    const idList = Prisma.join(conversationIds.map((id) => Prisma.sql`${id}::uuid`));
    const rows = await this.prisma.$queryRaw<Message[]>(Prisma.sql`
      SELECT DISTINCT ON ("conversationId") *
      FROM "messages"
      WHERE "organizationId" = ${organizationId}::uuid AND "conversationId" IN (${idList})
      ORDER BY "conversationId", "createdAt" DESC, "id" DESC`);
    return new Map(rows.map((m) => [m.conversationId, toCompactMessage(m)]));
  }
}
