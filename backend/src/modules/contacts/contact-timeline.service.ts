import { Injectable } from '@nestjs/common';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { TimelineQueryDto } from './dto/contacts.dto';

export type TimelineItemType =
  'message' | 'note' | 'consent' | 'campaign_recipient' | 'tag_assigned';

export interface TimelineItem {
  type: TimelineItemType;
  id: string;
  occurredAt: Date;
  data: Record<string, unknown>;
}

export interface TimelinePage {
  items: TimelineItem[];
  nextCursor: string | null;
}

// Each source is read newest first with the same page size, then merged and trimmed. The cursor
// is the timestamp of the last returned item, so a page never grows past the requested limit.
@Injectable()
export class ContactTimelineService {
  constructor(private readonly prisma: PrismaService) {}

  async timeline(
    organizationId: string,
    contactId: string,
    query: TimelineQueryDto,
  ): Promise<TimelinePage> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId },
      select: { id: true },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    const take = query.limit;
    const { before, offset } = parseCursor(query.cursor);
    // Each source may contribute every item of the page plus the ties skipped at the boundary, and
    // one extra row tells whether another page exists.
    const perSource = take + offset + 1;
    const lt = before ? { lte: before } : undefined;

    const [messages, notes, consents, recipients, tags] = await Promise.all([
      this.prisma.message.findMany({
        where: { contactId, organizationId, createdAt: lt },
        orderBy: { createdAt: 'desc' },
        take: perSource,
        select: {
          id: true,
          direction: true,
          type: true,
          status: true,
          body: true,
          conversationId: true,
          campaignId: true,
          createdAt: true,
        },
      }),
      this.prisma.contactNote.findMany({
        where: { contactId, createdAt: lt },
        orderBy: { createdAt: 'desc' },
        take: perSource,
      }),
      this.prisma.consentRecord.findMany({
        where: { contactId, recordedAt: lt },
        orderBy: { recordedAt: 'desc' },
        take: perSource,
      }),
      this.prisma.campaignRecipient.findMany({
        where: { contactId, createdAt: lt },
        orderBy: { createdAt: 'desc' },
        take: perSource,
        include: { campaign: { select: { id: true, name: true } } },
      }),
      this.prisma.contactTagAssignment.findMany({
        where: { contactId, assignedAt: lt },
        orderBy: { assignedAt: 'desc' },
        take: perSource,
        include: { tag: { select: { id: true, name: true, color: true } } },
      }),
    ]);

    const items: TimelineItem[] = [
      ...messages.map((m): TimelineItem => ({
        type: 'message',
        id: m.id,
        occurredAt: m.createdAt,
        data: {
          direction: m.direction,
          messageType: m.type,
          status: m.status,
          preview: m.body ? m.body.slice(0, 160) : null,
          conversationId: m.conversationId,
          campaignId: m.campaignId,
        },
      })),
      ...notes.map((n): TimelineItem => ({
        type: 'note',
        id: n.id,
        occurredAt: n.createdAt,
        data: { body: n.body, authorId: n.authorId },
      })),
      ...consents.map((c): TimelineItem => ({
        type: 'consent',
        id: c.id,
        occurredAt: c.recordedAt,
        data: { status: c.status, source: c.source, channel: c.channel, evidence: c.evidence },
      })),
      ...recipients.map((r): TimelineItem => ({
        type: 'campaign_recipient',
        id: r.id,
        occurredAt: r.createdAt,
        data: {
          campaignId: r.campaignId,
          campaignName: r.campaign.name,
          status: r.status,
          sentAt: r.sentAt,
          deliveredAt: r.deliveredAt,
          readAt: r.readAt,
          repliedAt: r.repliedAt,
          failedAt: r.failedAt,
          skippedReason: r.skippedReason,
        },
      })),
      ...tags.map((t): TimelineItem => ({
        type: 'tag_assigned',
        id: `${t.contactId}:${t.tagId}`,
        occurredAt: t.assignedAt,
        data: { tagId: t.tag.id, tagName: t.tag.name, color: t.tag.color },
      })),
    ];
    items.sort(compareItems);
    // Items stamped exactly at the cursor time come first; the ones already served are dropped.
    let skip = 0;
    while (
      before &&
      skip < offset &&
      skip < items.length &&
      items[skip].occurredAt.getTime() === before.getTime()
    ) {
      skip += 1;
    }
    const remaining = items.slice(skip);
    const page = remaining.slice(0, take);
    const hasMore = remaining.length > take;
    return {
      items: page,
      nextCursor: hasMore && page.length > 0 ? buildCursor(page, before, offset) : null,
    };
  }
}

function compareItems(a: TimelineItem, b: TimelineItem): number {
  const byTime = b.occurredAt.getTime() - a.occurredAt.getTime();
  if (byTime !== 0) return byTime;
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// The cursor is the last timestamp plus how many items at that timestamp were already returned,
// so items sharing a timestamp are never skipped between pages.
function parseCursor(cursor: string | undefined): { before?: Date; offset: number } {
  if (!cursor) return { offset: 0 };
  const [iso, count] = cursor.split('~');
  return { before: new Date(iso), offset: Number(count) || 0 };
}

function buildCursor(page: TimelineItem[], before: Date | undefined, offset: number): string {
  const last = page[page.length - 1].occurredAt;
  let ties = page.filter((i) => i.occurredAt.getTime() === last.getTime()).length;
  if (before && before.getTime() === last.getTime()) ties += offset;
  return `${last.toISOString()}~${ties}`;
}
