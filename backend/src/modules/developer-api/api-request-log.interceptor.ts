import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { ApiUsageCounter } from './api-usage.counter';

// Counts API key requests for usage billing and exposes the per key rate limit budget. Failures
// here are logged and swallowed so metering can never take the API down.
@Injectable()
export class ApiRequestLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ApiRequestLogInterceptor.name);

  constructor(
    private readonly counter: ApiUsageCounter,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const request = context.switchToHttp().getRequest<Request>();
    const principal = request.principal;
    if (
      principal?.actorType !== ActorType.API_KEY ||
      !principal.apiKeyId ||
      !principal.organizationId
    ) {
      return next.handle();
    }
    try {
      const response = context.switchToHttp().getResponse<Response>();
      const [limit, used] = await Promise.all([
        this.limitFor(principal.apiKeyId),
        this.counter.rateLimitUsed(principal.apiKeyId),
        this.counter.increment(principal.organizationId),
      ]);
      response.setHeader('X-RateLimit-Limit', String(limit));
      response.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - used)));
    } catch (error) {
      this.logger.warn(`API usage metering failed: ${(error as Error).message}`);
    }
    return next.handle();
  }

  private limitFor(apiKeyId: string): Promise<number> {
    return this.cache.remember(`apikey-limit:${apiKeyId}`, 60, async () => {
      const key = await this.prisma.apiKey.findUnique({
        where: { id: apiKeyId },
        select: { rateLimitPerMinute: true },
      });
      return key?.rateLimitPerMinute ?? 600;
    });
  }
}
