import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';

// Daily click counters live in one Redis hash per link and are kept for a little over a year,
// which is enough for the summary endpoint's longest supported range.
const CLICK_HASH_TTL_SECONDS = 400 * 24 * 3600;

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

@Injectable()
export class GrowthSupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  entryLinkUrl(slug: string): string {
    return `${this.appUrl()}/w/${slug}`;
  }

  widgetScriptUrl(publicKey: string): string {
    const base =
      this.config.get<string>('growth.widgetScriptUrl') ?? `${this.appUrl()}/widget/v1.js`;
    return `${base}?key=${encodeURIComponent(publicKey)}`;
  }

  optInUrl(publicKey: string): string {
    const prefix = this.config.get<string>('apiPrefix') ?? 'api';
    return `${this.appUrl()}/${prefix}/v1/growth/widgets/public/${publicKey}/opt-in`;
  }

  // Raw addresses are personal data; only a salted hash is used for limits and evidence.
  hashIp(ip: string | undefined): string {
    const salt = this.config.get<string>('growth.ipHashSalt') ?? '';
    return createHmac('sha256', salt)
      .update(ip ?? 'unknown')
      .digest('hex')
      .slice(0, 32);
  }

  // Fixed window counter. Returns false once the limit for the current window is exceeded.
  async consume(bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
    const key = this.redis.key('growth', 'rl', bucket);
    const count = await this.redis.client.incr(key);
    if (count === 1) {
      await this.redis.client.expire(key, windowSeconds);
    }
    return count <= limit;
  }

  async recordDailyClick(linkId: string, at = new Date()): Promise<void> {
    const key = this.redis.key('growth', 'clicks', linkId);
    await this.redis.client.hincrby(key, dayKey(at), 1);
    await this.redis.client.expire(key, CLICK_HASH_TTL_SECONDS);
  }

  async clicksBetween(linkId: string, from: Date, to: Date): Promise<number> {
    const all = await this.redis.client.hgetall(this.redis.key('growth', 'clicks', linkId));
    const start = dayKey(from);
    const end = dayKey(to);
    return Object.entries(all).reduce(
      (sum, [day, value]) => (day >= start && day <= end ? sum + Number(value) : sum),
      0,
    );
  }

  // Set once semantics used to make event listeners idempotent across redeliveries.
  async claimOnce(scope: string, id: string, ttlSeconds = 7 * 24 * 3600): Promise<boolean> {
    const key = this.redis.key('growth', 'once', scope, id);
    const result = await this.redis.client.set(key, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  async findPhoneDigits(organizationId: string, channelId: string): Promise<string | null> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
      select: {
        settings: true,
        whatsappAccount: {
          select: { phoneNumbers: { select: { displayPhoneNumber: true, isDefault: true } } },
        },
      },
    });
    if (!channel) {
      return null;
    }
    const numbers = channel.whatsappAccount?.phoneNumbers ?? [];
    const preferred = numbers.find((n) => n.isDefault) ?? numbers[0];
    const settings = channel.settings as Record<string, unknown> | null;
    const fallback =
      typeof settings?.displayPhoneNumber === 'string' ? settings.displayPhoneNumber : null;
    const digits = (preferred?.displayPhoneNumber ?? fallback ?? '').replace(/\D/g, '');
    return digits.length >= 6 ? digits : null;
  }

  async requirePhoneDigits(organizationId: string, channelId: string): Promise<string> {
    const exists = await this.prisma.channel.count({
      where: { id: channelId, organizationId, deletedAt: null },
    });
    if (exists === 0) {
      throw new ValidationDomainError('Channel was not found in this organization', {
        field: 'channelId',
      });
    }
    const digits = await this.findPhoneDigits(organizationId, channelId);
    if (!digits) {
      throw new ValidationDomainError('Channel has no WhatsApp phone number', {
        field: 'channelId',
      });
    }
    return digits;
  }

  private appUrl(): string {
    return (this.config.get<string>('appUrl') ?? 'http://localhost:3000').replace(/\/+$/, '');
  }
}
