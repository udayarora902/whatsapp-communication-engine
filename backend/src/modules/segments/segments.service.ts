import { Injectable } from '@nestjs/common';
import { OptInStatus, Prisma, Segment } from '@prisma/client';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { CacheService } from '../../infra/redis/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CONTACT_LIST_INCLUDE, presentContact } from '../contacts/contact-filters';
import { SegmentResolutionPort } from '../contacts/contacts.contracts';
import { SuppressionService } from '../contacts/suppression.service';
import {
  CreateSegmentDto,
  ListSegmentsQueryDto,
  SegmentContactsQueryDto,
  UpdateSegmentDto,
} from './dto/segments.dto';
import { compileSegmentRules } from './rules/segment-rule.compiler';
import { EMPTY_RULES, SegmentRules } from './rules/segment-rule.types';
import { validateSegmentRules } from './rules/segment-rule.validator';

export interface ResolveSource {
  segmentId?: string;
  rules?: unknown;
  contactIds?: string[];
  tagIds?: string[];
}

export interface ResolveOptions {
  batchSize?: number;
  excludeOptedOut?: boolean;
}

const COUNT_CACHE_SECONDS = 60;
const MAX_BATCH = 2000;

@Injectable()
export class SegmentsService implements SegmentResolutionPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly suppression: SuppressionService,
  ) {}

  async list(organizationId: string, query: ListSegmentsQueryDto): Promise<Paginated<Segment>> {
    const where: Prisma.SegmentWhereInput = {
      organizationId,
      name: query.search ? { contains: query.search, mode: 'insensitive' } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.segment.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.segment.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async getById(organizationId: string, segmentId: string): Promise<Segment> {
    const segment = await this.prisma.segment.findFirst({
      where: { id: segmentId, organizationId },
    });
    if (!segment) {
      throw new NotFoundDomainError('Segment', segmentId);
    }
    return segment;
  }

  async create(organizationId: string, dto: CreateSegmentDto): Promise<Segment> {
    const rules = this.parseRules(dto.rules);
    const clash = await this.prisma.segment.findFirst({
      where: { organizationId, name: dto.name },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictDomainError(`Segment ${dto.name} already exists`, { segmentId: clash.id });
    }
    const count = await this.countFor(organizationId, rules);
    return this.prisma.segment.create({
      data: {
        organizationId,
        name: dto.name,
        description: dto.description,
        rules: rules as unknown as Prisma.InputJsonValue,
        isDynamic: dto.isDynamic ?? true,
        cachedCount: count,
        countedAt: new Date(),
      },
    });
  }

  async update(organizationId: string, segmentId: string, dto: UpdateSegmentDto): Promise<Segment> {
    const current = await this.getById(organizationId, segmentId);
    if (dto.name && dto.name !== current.name) {
      const clash = await this.prisma.segment.findFirst({
        where: { organizationId, name: dto.name, NOT: { id: current.id } },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictDomainError(`Segment ${dto.name} already exists`, {
          segmentId: clash.id,
        });
      }
    }
    const rules = dto.rules ? this.parseRules(dto.rules) : undefined;
    const updated = await this.prisma.segment.update({
      where: { id: current.id },
      data: {
        name: dto.name,
        description: dto.description,
        isDynamic: dto.isDynamic,
        rules: rules ? (rules as unknown as Prisma.InputJsonValue) : undefined,
        cachedCount: rules ? null : undefined,
        countedAt: rules ? null : undefined,
      },
    });
    if (rules) {
      await this.cache.forget(this.countKey(organizationId, current.id));
    }
    return updated;
  }

  async remove(organizationId: string, segmentId: string): Promise<void> {
    const segment = await this.getById(organizationId, segmentId);
    await this.prisma.segment.delete({ where: { id: segment.id } });
    await this.cache.forget(this.countKey(organizationId, segment.id));
  }

  async preview(organizationId: string, rawRules: unknown): Promise<{ count: number }> {
    const rules = this.parseRules(rawRules);
    return { count: await this.countFor(organizationId, rules) };
  }

  async refreshCount(organizationId: string, segmentId: string): Promise<Segment> {
    const segment = await this.getById(organizationId, segmentId);
    const count = await this.countFor(organizationId, this.rulesOf(segment));
    await this.cache.forget(this.countKey(organizationId, segment.id));
    return this.prisma.segment.update({
      where: { id: segment.id },
      data: { cachedCount: count, countedAt: new Date() },
    });
  }

  // Counts are cached briefly because dashboards poll them while the underlying query can be heavy.
  cachedCount(organizationId: string, segmentId: string): Promise<number> {
    return this.cache.remember(
      this.countKey(organizationId, segmentId),
      COUNT_CACHE_SECONDS,
      async () => {
        const segment = await this.getById(organizationId, segmentId);
        return this.countFor(organizationId, this.rulesOf(segment));
      },
    );
  }

  async contacts(organizationId: string, segmentId: string, query: SegmentContactsQueryDto) {
    const segment = await this.getById(organizationId, segmentId);
    const where = this.whereFor(organizationId, this.rulesOf(segment));
    const [items, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        include: CONTACT_LIST_INCLUDE,
      }),
      this.prisma.contact.count({ where }),
    ]);
    return paginate(items.map(presentContact), total, query);
  }

  async isMember(organizationId: string, segmentId: string, contactId: string): Promise<boolean> {
    const segment = await this.getById(organizationId, segmentId);
    const where = this.whereFor(organizationId, this.rulesOf(segment));
    const count = await this.prisma.contact.count({ where: { AND: [where, { id: contactId }] } });
    return count > 0;
  }

  async *resolveContactIds(
    organizationId: string,
    source: ResolveSource,
    options: ResolveOptions = {},
  ): AsyncIterable<string[]> {
    const batchSize = Math.min(Math.max(options.batchSize ?? 500, 1), MAX_BATCH);
    const excludeOptedOut = options.excludeOptedOut ?? true;
    const where = await this.whereForSource(organizationId, source, excludeOptedOut);
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.contact.findMany({
        where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, phoneE164: true },
      });
      if (batch.length === 0) {
        return;
      }
      cursor = batch[batch.length - 1].id;
      let ids = batch.map((c) => c.id);
      if (excludeOptedOut) {
        const suppressed = await this.suppression.filterSuppressed(
          organizationId,
          batch.map((c) => c.phoneE164),
        );
        ids = batch.filter((c) => !suppressed.has(c.phoneE164)).map((c) => c.id);
      }
      if (ids.length > 0) {
        yield ids;
      }
      if (batch.length < batchSize) {
        return;
      }
    }
  }

  private async whereForSource(
    organizationId: string,
    source: ResolveSource,
    excludeOptedOut: boolean,
  ): Promise<Prisma.ContactWhereInput> {
    const and: Prisma.ContactWhereInput[] = [{ organizationId, deletedAt: null }];
    if (excludeOptedOut) {
      and.push({ optInStatus: { not: OptInStatus.OPTED_OUT } });
    }
    if (source.segmentId) {
      const segment = await this.getById(organizationId, source.segmentId);
      and.push(compileSegmentRules(this.rulesOf(segment), { organizationId }));
    }
    if (source.rules !== undefined && source.rules !== null) {
      and.push(compileSegmentRules(this.parseRules(source.rules), { organizationId }));
    }
    if (source.contactIds) {
      and.push({ id: { in: source.contactIds.slice(0, 10000) } });
    }
    if (source.tagIds && source.tagIds.length > 0) {
      and.push({ tagAssignments: { some: { tagId: { in: source.tagIds } } } });
    }
    return { AND: and };
  }

  whereFor(organizationId: string, rules: SegmentRules): Prisma.ContactWhereInput {
    return {
      AND: [{ organizationId, deletedAt: null }, compileSegmentRules(rules, { organizationId })],
    };
  }

  private countFor(organizationId: string, rules: SegmentRules): Promise<number> {
    return this.prisma.contact.count({ where: this.whereFor(organizationId, rules) });
  }

  parseRules(raw: unknown): SegmentRules {
    const result = validateSegmentRules(raw);
    if (!result.ok) {
      throw new ValidationDomainError('Segment rules are invalid', { rules: result.errors });
    }
    return result.rules;
  }

  private rulesOf(segment: Segment): SegmentRules {
    const result = validateSegmentRules(segment.rules);
    return result.ok ? result.rules : EMPTY_RULES;
  }

  private countKey(organizationId: string, segmentId: string): string {
    return `segment-count:${organizationId}:${segmentId}`;
  }
}
