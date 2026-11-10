import { AiAgent } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CacheService } from '../../../infra/redis/cache.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { UsageLimitExceededError } from '../../billing/billing.errors';
import { UsageService } from '../../billing/usage.service';
import { normalizeEscalationRules } from '../ai-agents.types';
import { AiBudgetService, isBudgetExhausted, startOfUtcMonth } from './ai-budget.service';
import { AI_REPLY_INTERVAL_MS, ConversationRateLimiter } from './conversation-rate-limiter';
import { RunPreflightService } from './run-preflight.service';

const passthroughCache = {
  remember: jest.fn((_key: string, _ttl: number, loader: () => Promise<unknown>) => loader()),
} as unknown as CacheService & { remember: jest.Mock };

describe('AiBudgetService', () => {
  it('compares spend to the budget inclusively and ignores missing budgets', () => {
    expect(isBudgetExhausted(100, 100)).toBe(true);
    expect(isBudgetExhausted(99, 100)).toBe(false);
    expect(isBudgetExhausted(0, 0)).toBe(true);
    expect(isBudgetExhausted(1e12, undefined)).toBe(false);
    expect(startOfUtcMonth(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('sums month to date cost for the agent through a 60 second cache', async () => {
    const aggregate = jest.fn().mockResolvedValue({ _sum: { costMicros: BigInt(1500) } });
    const prisma = { aiRun: { aggregate } } as unknown as PrismaService;
    const service = new AiBudgetService(prisma, passthroughCache);
    const status = await service.status('org', 'agent', 1000);
    expect(status).toEqual({ exhausted: true, spentMicros: 1500, budgetMicros: 1000 });
    const [key, ttl] = passthroughCache.remember.mock.calls[0];
    expect(key).toMatch(/^ai-budget:org:agent:\d{4}-\d{2}$/);
    expect(ttl).toBe(60);
    expect(aggregate.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
      agentId: 'agent',
    });
    expect(await service.status('org', 'agent', undefined)).toEqual({
      exhausted: false,
      spentMicros: 0,
    });
    expect(aggregate).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationRateLimiter', () => {
  it('allows one reply per interval and reports the remaining wait', async () => {
    const client = { set: jest.fn(), pttl: jest.fn() };
    const redis = {
      client,
      key: (...p: string[]) => p.join(':'),
      del: jest.fn(),
    } as unknown as RedisService;
    const limiter = new ConversationRateLimiter(redis);
    client.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    client.pttl.mockResolvedValueOnce(3200);
    expect(await limiter.tryAcquire('org', 'conv')).toEqual({ ok: true });
    expect(client.set).toHaveBeenCalledWith(
      'ai-reply:org:conv',
      '1',
      'PX',
      AI_REPLY_INTERVAL_MS,
      'NX',
    );
    expect(await limiter.tryAcquire('org', 'conv')).toEqual({ ok: false, retryAfterMs: 3200 });
    await limiter.release('org', 'conv');
    expect(redis.del).toHaveBeenCalledWith('ai-reply:org:conv');
  });
});

describe('RunPreflightService', () => {
  const agent = {
    id: 'agent',
    maxTurnsPerConversation: 20,
    settings: { monthlyBudgetMicros: 500 },
  } as unknown as AiAgent;
  const input = (latestText = 'hello') => ({
    organizationId: 'org',
    agent,
    conversationId: 'conv',
    latestText,
    escalationRules: normalizeEscalationRules({ keywords: ['lawyer'] }),
  });

  function build(opts: { turns?: number; usageError?: Error; spent?: number }) {
    const prisma = { message: { count: jest.fn().mockResolvedValue(opts.turns ?? 0) } };
    const usage = {
      assertWithinLimit: opts.usageError
        ? jest.fn().mockRejectedValue(opts.usageError)
        : jest.fn().mockResolvedValue(undefined),
    };
    const budget = {
      status: jest.fn().mockResolvedValue({
        exhausted: (opts.spent ?? 0) >= 500,
        spentMicros: opts.spent ?? 0,
        budgetMicros: 500,
      }),
    };
    const service = new RunPreflightService(
      prisma as unknown as PrismaService,
      usage as unknown as UsageService,
      budget as unknown as AiBudgetService,
    );
    return { service, usage, budget };
  }

  it('returns no reason when every check passes and checks AI_RUNS for one more run', async () => {
    const { service, usage, budget } = build({});
    expect(await service.escalationReason(input())).toBeUndefined();
    expect(usage.assertWithinLimit).toHaveBeenCalledWith('org', 'AI_RUNS', 1);
    expect(budget.status).toHaveBeenCalledWith('org', 'agent', 500);
  });

  it('escalates on turn limits and keywords before any lookup', async () => {
    const turns = build({ turns: 20 });
    expect(await turns.service.escalationReason(input())).toBe('max_turns');
    const keyword = build({});
    expect(await keyword.service.escalationReason(input('my lawyer will call'))).toBe('keyword');
    expect(keyword.usage.assertWithinLimit).not.toHaveBeenCalled();
  });

  it('escalates with usage_limit when the plan meter is exhausted', async () => {
    const { service, budget } = build({ usageError: new UsageLimitExceededError({}) });
    expect(await service.escalationReason(input())).toBe('usage_limit');
    expect(budget.status).not.toHaveBeenCalled();
  });

  it('escalates with budget_exhausted instead of calling the model', async () => {
    const { service } = build({ spent: 700 });
    expect(await service.escalationReason(input())).toBe('budget_exhausted');
  });

  it('rethrows unexpected errors from the usage check', async () => {
    const { service } = build({ usageError: new Error('redis down') });
    await expect(service.escalationReason(input())).rejects.toThrow('redis down');
  });
});
