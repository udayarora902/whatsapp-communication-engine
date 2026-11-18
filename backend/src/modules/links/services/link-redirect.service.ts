import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { QUEUES } from '../../../infra/queue/queue-names';
import { RedisService } from '../../../infra/redis/redis.service';
import { hashIp, truncate } from '../click-utils';
import { CODE_PATTERN } from '../link-url';
import {
  LinkClickJobData,
  MISSING_CACHE_TTL_SECONDS,
  REDIRECT_CACHE_TTL_SECONDS,
  redirectCacheKey,
  REFERER_MAX,
  USER_AGENT_MAX,
} from '../links.constants';

interface CachedRedirect {
  target: string | null;
  expiresAt: string | null;
}

export interface ClickRequestInfo {
  ip?: string;
  userAgent?: string;
  referer?: string;
}

// The redirect path only touches Redis on a warm cache: one GET for the target and one job push.
@Injectable()
export class LinkRedirectService {
  private readonly logger = new Logger(LinkRedirectService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    @InjectQueue(QUEUES.LINK_CLICK) private readonly queue: Queue<LinkClickJobData>,
  ) {}

  async resolve(code: string, now = new Date()): Promise<string | null> {
    if (!CODE_PATTERN.test(code)) {
      return null;
    }
    const entry = await this.lookup(code);
    if (!entry.target) {
      return null;
    }
    if (entry.expiresAt && new Date(entry.expiresAt) <= now) {
      return null;
    }
    return entry.target;
  }

  async recordClick(code: string, info: ClickRequestInfo, now = new Date()): Promise<void> {
    const salt = this.config.get<string>('growth.ipHashSalt') ?? '';
    const clickId = randomUUID();
    const data: LinkClickJobData = {
      clickId,
      code,
      ipHash: hashIp(info.ip, salt),
      userAgent: truncate(info.userAgent, USER_AGENT_MAX),
      referer: truncate(info.referer, REFERER_MAX),
      clickedAt: now.toISOString(),
    };
    try {
      // The click id doubles as the job id and the LinkClick primary key, so a retried job can
      // never insert the same click twice while separate clicks are never deduplicated.
      await this.queue.add('click', data, { jobId: clickId });
    } catch (error) {
      this.logger.warn(`Could not enqueue a click for link ${code}: ${(error as Error).message}`);
    }
  }

  private async lookup(code: string): Promise<CachedRedirect> {
    const key = this.redis.key(...redirectCacheKey(code));
    try {
      const cached = await this.redis.getJson<CachedRedirect>(key);
      if (cached) {
        return cached;
      }
    } catch (error) {
      this.logger.warn(`Redirect cache read failed: ${(error as Error).message}`);
    }
    // The code is globally unique and only the public target is cached, so no tenant data is
    // exposed through the cache.
    const link = await this.prisma.trackedLink.findUnique({
      where: { code },
      select: { targetUrl: true, expiresAt: true },
    });
    const entry: CachedRedirect = {
      target: link?.targetUrl ?? null,
      expiresAt: link?.expiresAt?.toISOString() ?? null,
    };
    const ttl = link ? REDIRECT_CACHE_TTL_SECONDS : MISSING_CACHE_TTL_SECONDS;
    try {
      await this.redis.setJson(key, entry, ttl);
    } catch (error) {
      this.logger.warn(`Redirect cache write failed: ${(error as Error).message}`);
    }
    return entry;
  }
}
