import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { slugify } from '../../common/utils/slug';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  DEFAULT_UTM,
  findUrls,
  generateCode,
  isDynamicUrl,
  isShortLink,
  mergeUtm,
  normalizeUtm,
  parseSafeTarget,
  replaceUrls,
  UnsafeTargetError,
} from './link-url';
import { CreatedTrackedLink, LinkTrackingPort, TrackedLinkContext } from './links.contracts';

const MAX_CODE_ATTEMPTS = 5;
const CAMPAIGN_NAME_TTL_MS = 5 * 60_000;
const CAMPAIGN_NAME_CACHE_MAX = 500;

export interface CreateTrackedLinkOptions {
  expiresAt?: Date;
}

@Injectable()
export class LinksService implements LinkTrackingPort {
  private readonly logger = new Logger(LinksService.name);
  // Keyed by organization and campaign, so a slug can never be served to another tenant.
  private readonly campaignSlugs = new Map<string, { slug: string; expires: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  get shortLinkBaseUrl(): string {
    const base = this.config.get<string>('growth.shortLinkBaseUrl') ?? 'http://localhost:3000/l';
    return base.replace(/\/+$/, '');
  }

  shortUrlFor(code: string): string {
    return `${this.shortLinkBaseUrl}/${code}`;
  }

  async createTrackedLink(
    targetUrl: string,
    context: TrackedLinkContext,
    options: CreateTrackedLinkOptions = {},
  ): Promise<CreatedTrackedLink> {
    let parsed: URL;
    try {
      parsed = parseSafeTarget(targetUrl.trim());
    } catch (error) {
      if (error instanceof UnsafeTargetError) {
        throw new ValidationDomainError(error.message, { field: 'targetUrl' });
      }
      throw error;
    }
    const defaults: Record<string, string> = { ...DEFAULT_UTM };
    if (context.campaignId) {
      defaults.utm_campaign = await this.campaignSlug(context.organizationId, context.campaignId);
    }
    const { url, utm } = mergeUtm(parsed, defaults, normalizeUtm(context.utm));
    const finalUrl = url.toString();
    if (finalUrl.length > 4096) {
      throw new ValidationDomainError('Target URL with tracking parameters is too long');
    }
    for (let attempt = 1; ; attempt += 1) {
      const code = generateCode();
      try {
        const link = await this.prisma.trackedLink.create({
          data: {
            organizationId: context.organizationId,
            code,
            targetUrl: finalUrl,
            campaignId: context.campaignId ?? null,
            variantKey: context.variantKey ?? null,
            contactId: context.contactId ?? null,
            messageId: context.messageId ?? null,
            workflowExecutionId: context.workflowExecutionId ?? null,
            utm,
            expiresAt: options.expiresAt ?? null,
          },
          select: { id: true, code: true },
        });
        return { id: link.id, code: link.code, shortUrl: this.shortUrlFor(link.code) };
      } catch (error) {
        const collision =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!collision || attempt >= MAX_CODE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  async rewriteText(text: string, context: TrackedLinkContext): Promise<string> {
    if (!text) {
      return text;
    }
    const matches = findUrls(text);
    if (matches.length === 0) {
      return text;
    }
    const base = this.shortLinkBaseUrl;
    const replacements = new Map<string, string>();
    for (const { url } of matches) {
      if (replacements.has(url) || isShortLink(url, base) || isDynamicUrl(url)) {
        continue;
      }
      try {
        const link = await this.createTrackedLink(url, context);
        replacements.set(url, link.shortUrl);
      } catch (error) {
        // An unsafe or malformed URL stays as written; the message itself must still go out.
        if (!(error instanceof ValidationDomainError)) {
          throw error;
        }
        this.logger.debug(`Left an untrackable URL unchanged for org ${context.organizationId}`);
      }
    }
    return replacements.size > 0 ? replaceUrls(text, matches, replacements) : text;
  }

  private async campaignSlug(organizationId: string, campaignId: string): Promise<string> {
    const key = `${organizationId}:${campaignId}`;
    const now = Date.now();
    const hit = this.campaignSlugs.get(key);
    if (hit && hit.expires > now) {
      return hit.slug;
    }
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId },
      select: { name: true },
    });
    const slug = (campaign && slugify(campaign.name)) || campaignId;
    if (this.campaignSlugs.size >= CAMPAIGN_NAME_CACHE_MAX) {
      const oldest = this.campaignSlugs.keys().next().value;
      if (oldest !== undefined) {
        this.campaignSlugs.delete(oldest);
      }
    }
    this.campaignSlugs.set(key, { slug, expires: now + CAMPAIGN_NAME_TTL_MS });
    return slug;
  }
}
