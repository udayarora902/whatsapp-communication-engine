import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paginate, Paginated } from '../../../common/dto/pagination.dto';
import { NotFoundDomainError, ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ListLinksQueryDto } from '../dto/links.dto';
import { LinksService } from '../links.service';

const TIMELINE_LIMIT = 100;
const TOP_LINKS_LIMIT = 10;

const LINK_SELECT = {
  id: true,
  code: true,
  targetUrl: true,
  campaignId: true,
  variantKey: true,
  contactId: true,
  messageId: true,
  workflowExecutionId: true,
  utm: true,
  clickCount: true,
  firstClickedAt: true,
  lastClickedAt: true,
  expiresAt: true,
  createdAt: true,
} satisfies Prisma.TrackedLinkSelect;

type LinkRow = Prisma.TrackedLinkGetPayload<{ select: typeof LINK_SELECT }>;

export interface LinkSummary {
  campaignId: string | null;
  totalClicks: number;
  uniqueClicks: number;
  botClicks: number;
  topLinks: Array<{ targetUrl: string; links: number; totalClicks: number; uniqueClicks: number }>;
}

// Unique visitors are keyed by contact when the link was personalised and by hashed address
// otherwise, so anonymous standalone links still get a sensible unique count.
const VISITOR_KEY = Prisma.sql`COALESCE(c."contactId"::text, c."ipHash", c.id::text)`;

@Injectable()
export class LinksQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinksService,
  ) {}

  async list(
    organizationId: string,
    query: ListLinksQueryDto,
  ): Promise<Paginated<LinkRow & { shortUrl: string }>> {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = new Date(query.from);
    if (query.to) createdAt.lt = new Date(query.to);
    if (createdAt.gte && createdAt.lt && createdAt.gte >= createdAt.lt) {
      throw new ValidationDomainError('from must be earlier than to');
    }
    const where: Prisma.TrackedLinkWhereInput = {
      organizationId,
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.contactId ? { contactId: query.contactId } : {}),
      ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.trackedLink.findMany({
        where,
        select: LINK_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.trackedLink.count({ where }),
    ]);
    return paginate(
      items.map((l) => this.withShortUrl(l)),
      total,
      query,
    );
  }

  async detail(organizationId: string, id: string) {
    const link = await this.prisma.trackedLink.findFirst({
      where: { id, organizationId },
      select: LINK_SELECT,
    });
    if (!link) {
      throw new NotFoundDomainError('Tracked link', id);
    }
    const [clicks, daily] = await Promise.all([
      this.prisma.linkClick.findMany({
        where: { organizationId, linkId: id },
        orderBy: { clickedAt: 'desc' },
        take: TIMELINE_LIMIT,
        select: {
          id: true,
          clickedAt: true,
          isBot: true,
          contactId: true,
          userAgent: true,
          referer: true,
        },
      }),
      this.prisma.$queryRaw<Array<{ day: Date; clicks: number; botClicks: number }>>(Prisma.sql`
        SELECT date_trunc('day', c."clickedAt") AS day,
          count(*) FILTER (WHERE NOT c."isBot")::int AS clicks,
          count(*) FILTER (WHERE c."isBot")::int AS "botClicks"
        FROM link_clicks c
        WHERE c."organizationId" = ${organizationId}::uuid AND c."linkId" = ${id}::uuid
        GROUP BY 1 ORDER BY 1 DESC LIMIT 90`),
    ]);
    return {
      ...this.withShortUrl(link),
      timeline: clicks,
      daily: daily.map((d) => ({ day: new Date(d.day).toISOString().slice(0, 10), ...count(d) })),
    };
  }

  async summary(organizationId: string, campaignId?: string): Promise<LinkSummary> {
    if (campaignId) {
      const campaign = await this.prisma.campaign.findFirst({
        where: { id: campaignId, organizationId },
        select: { id: true },
      });
      if (!campaign) {
        throw new NotFoundDomainError('Campaign', campaignId);
      }
    }
    const scope = campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}::uuid` : Prisma.empty;
    const [totals, top] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: number; uniq: number; bot: number }>>(Prisma.sql`
        SELECT count(*) FILTER (WHERE NOT c."isBot")::int AS total,
          count(DISTINCT ${VISITOR_KEY}) FILTER (WHERE NOT c."isBot")::int AS uniq,
          count(*) FILTER (WHERE c."isBot")::int AS bot
        FROM link_clicks c
        WHERE c."organizationId" = ${organizationId}::uuid ${scope}`),
      this.prisma.$queryRaw<
        Array<{ targetUrl: string; links: number; totalClicks: number; uniqueClicks: number }>
      >(Prisma.sql`
        SELECT l."targetUrl", count(DISTINCT l.id)::int AS links,
          count(*)::int AS "totalClicks",
          count(DISTINCT ${VISITOR_KEY})::int AS "uniqueClicks"
        FROM link_clicks c
        JOIN tracked_links l ON l.id = c."linkId" AND l."organizationId" = c."organizationId"
        WHERE c."organizationId" = ${organizationId}::uuid AND NOT c."isBot" ${scope}
        GROUP BY l."targetUrl"
        ORDER BY "totalClicks" DESC, l."targetUrl"
        LIMIT ${TOP_LINKS_LIMIT}`),
    ]);
    const t = totals[0];
    return {
      campaignId: campaignId ?? null,
      totalClicks: Number(t?.total ?? 0),
      uniqueClicks: Number(t?.uniq ?? 0),
      botClicks: Number(t?.bot ?? 0),
      topLinks: top.map((r) => ({
        targetUrl: r.targetUrl,
        links: Number(r.links),
        totalClicks: Number(r.totalClicks),
        uniqueClicks: Number(r.uniqueClicks),
      })),
    };
  }

  private withShortUrl(link: LinkRow): LinkRow & { shortUrl: string } {
    return { ...link, shortUrl: this.links.shortUrlFor(link.code) };
  }
}

function count(row: { clicks: number; botClicks: number }) {
  return { clicks: Number(row.clicks), botClicks: Number(row.botClicks) };
}
