import { Injectable, Logger } from '@nestjs/common';
import { Prisma, WhatsAppEntryLink } from '@prisma/client';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { paginate, Paginated, PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithTenant } from '../../../infra/tenancy/tenant-context';
import { GrowthSupportService } from '../common/growth-support.service';
import { generateSlug } from '../common/random-codes';
import { appendReferenceToken, buildWaMeUrl, SLUG_LENGTH } from '../common/reference-token';
import { CreateEntryLinkDto, UpdateEntryLinkDto } from '../dto/entry-links.dto';
import { qrSvgForText } from '../qr/qr-svg';

const SLUG_ATTEMPTS = 5;
const SLUG_FORMAT = new RegExp(`^[A-Z0-9]{${SLUG_LENGTH}}$`);

export type EntryLinkView = WhatsAppEntryLink & { shortUrl: string; waUrl?: string | null };

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class EntryLinksService {
  private readonly logger = new Logger(EntryLinksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: GrowthSupportService,
  ) {}

  async create(organizationId: string, dto: CreateEntryLinkDto): Promise<EntryLinkView> {
    await this.support.requirePhoneDigits(organizationId, dto.channelId);
    for (let attempt = 1; ; attempt += 1) {
      try {
        const link = await this.prisma.whatsAppEntryLink.create({
          data: {
            organizationId,
            channelId: dto.channelId,
            name: dto.name,
            slug: generateSlug(),
            prefilledText: dto.prefilledText ?? null,
            tagNames: this.cleanTags(dto.tagNames),
            utm: (dto.utm ?? {}) as Prisma.InputJsonValue,
            isActive: dto.isActive ?? true,
          },
        });
        return this.present(link);
      } catch (error) {
        // Slug collisions are astronomically rare but cheap to retry.
        if (!isUniqueViolation(error) || attempt >= SLUG_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  async list(organizationId: string, query: PaginationQueryDto): Promise<Paginated<EntryLinkView>> {
    const where = { organizationId };
    const [items, total] = await Promise.all([
      this.prisma.whatsAppEntryLink.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.whatsAppEntryLink.count({ where }),
    ]);
    return paginate(
      items.map((link) => this.present(link)),
      total,
      query,
    );
  }

  async get(organizationId: string, id: string): Promise<EntryLinkView> {
    const link = await this.require(organizationId, id);
    return { ...this.present(link), waUrl: await this.waUrlFor(link) };
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateEntryLinkDto,
  ): Promise<EntryLinkView> {
    const current = await this.require(organizationId, id);
    if (dto.channelId && dto.channelId !== current.channelId) {
      await this.support.requirePhoneDigits(organizationId, dto.channelId);
    }
    await this.prisma.whatsAppEntryLink.updateMany({
      where: { id, organizationId },
      data: {
        name: dto.name,
        channelId: dto.channelId,
        prefilledText: dto.prefilledText,
        tagNames: dto.tagNames ? this.cleanTags(dto.tagNames) : undefined,
        utm: dto.utm ? (dto.utm as Prisma.InputJsonValue) : undefined,
        isActive: dto.isActive,
      },
    });
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const result = await this.prisma.whatsAppEntryLink.deleteMany({
      where: { id, organizationId },
    });
    if (result.count === 0) {
      throw new NotFoundDomainError('Entry link', id);
    }
  }

  async qrSvg(
    organizationId: string,
    id: string,
    target: 'short' | 'wa' = 'short',
  ): Promise<string> {
    const link = await this.require(organizationId, id);
    if (target === 'wa') {
      const waUrl = await this.waUrlFor(link);
      if (!waUrl) {
        throw new NotFoundDomainError('WhatsApp number for this link');
      }
      return qrSvgForText(waUrl);
    }
    return qrSvgForText(this.support.entryLinkUrl(link.slug));
  }

  // Public redirect. Unknown, malformed and inactive slugs all look the same to the caller.
  async resolveRedirect(rawSlug: string): Promise<string> {
    const slug = rawSlug.toUpperCase();
    if (!SLUG_FORMAT.test(slug)) {
      throw new NotFoundDomainError('Link');
    }
    const link = await this.prisma.whatsAppEntryLink.findFirst({
      where: { slug, isActive: true },
    });
    if (!link) {
      throw new NotFoundDomainError('Link');
    }
    return runWithTenant(link.organizationId, async () => {
      const waUrl = await this.waUrlFor(link);
      if (!waUrl) {
        throw new NotFoundDomainError('Link');
      }
      await this.prisma.whatsAppEntryLink.updateMany({
        where: { id: link.id, organizationId: link.organizationId },
        data: { clickCount: { increment: 1 } },
      });
      await this.support.recordDailyClick(link.id).catch((error: Error) => {
        this.logger.warn(`Daily click counter failed: ${error.message}`);
      });
      return waUrl;
    });
  }

  private async waUrlFor(link: WhatsAppEntryLink): Promise<string | null> {
    const digits = await this.support.findPhoneDigits(link.organizationId, link.channelId);
    return digits
      ? buildWaMeUrl(digits, appendReferenceToken(link.prefilledText, link.slug))
      : null;
  }

  private async require(organizationId: string, id: string): Promise<WhatsAppEntryLink> {
    const link = await this.prisma.whatsAppEntryLink.findFirst({ where: { id, organizationId } });
    if (!link) {
      throw new NotFoundDomainError('Entry link', id);
    }
    return link;
  }

  private present(link: WhatsAppEntryLink): EntryLinkView {
    return { ...link, shortUrl: this.support.entryLinkUrl(link.slug) };
  }

  private cleanTags(tags: string[] | undefined): string[] {
    return [...new Set((tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0))];
  }
}
