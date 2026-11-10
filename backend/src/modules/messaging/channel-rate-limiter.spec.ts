import { ChannelRateLimiterService, tokenBucketStep } from './channel-rate-limiter.service';
import { RedisService } from '../../infra/redis/redis.service';

describe('tokenBucketStep', () => {
  it('starts full and allows a burst of one second worth of messages', () => {
    let state = null as ReturnType<typeof tokenBucketStep>['state'] | null;
    for (let i = 0; i < 20; i += 1) {
      const result = tokenBucketStep(state, 1000, 20);
      expect(result.decision.allowed).toBe(true);
      state = result.state;
    }
    const blocked = tokenBucketStep(state, 1000, 20);
    expect(blocked.decision.allowed).toBe(false);
    expect(blocked.decision.retryAfterMs).toBe(50);
  });

  it('refills proportionally to elapsed time', () => {
    const drained = { tokens: 0, updatedAt: 0 };
    expect(tokenBucketStep(drained, 25, 20).decision.allowed).toBe(false);
    const after50ms = tokenBucketStep(drained, 50, 20);
    expect(after50ms.decision.allowed).toBe(true);
    expect(after50ms.state.tokens).toBeCloseTo(0);
  });

  it('never exceeds capacity after a long idle period', () => {
    const result = tokenBucketStep({ tokens: 0, updatedAt: 0 }, 60_000, 5);
    expect(result.state.tokens).toBe(4);
    expect(result.decision.remaining).toBe(4);
  });

  it('ignores clock skew where the stored timestamp is in the future', () => {
    const result = tokenBucketStep({ tokens: 0.5, updatedAt: 10_000 }, 5_000, 10);
    expect(result.decision.allowed).toBe(false);
    expect(result.decision.retryAfterMs).toBe(50);
  });
});

describe('ChannelRateLimiterService', () => {
  function build(evalResult: [number, number, number]) {
    const eval_ = jest.fn().mockResolvedValue(evalResult);
    const redis = {
      key: (...parts: string[]) => ['wce', ...parts].join(':'),
      client: { eval: eval_ },
      del: jest.fn(),
    } as unknown as RedisService;
    return { service: new ChannelRateLimiterService(redis), eval_ };
  }

  it('maps an allowed script result', async () => {
    const { service, eval_ } = build([1, 0, 19]);
    const decision = await service.tryAcquire('chan-1', 20, 12345);
    expect(decision).toEqual({ allowed: true, retryAfterMs: 0, remaining: 19 });
    const args = eval_.mock.calls[0];
    expect(args[1]).toBe(1);
    expect(args[2]).toBe('wce:ratelimit:channel:chan-1');
    expect(args[3]).toBe('20');
    expect(args[5]).toBe('12345');
  });

  it('maps a rejected script result with a wait hint', async () => {
    const { service } = build([0, 50, 0]);
    expect(await service.tryAcquire('chan-1', 20)).toEqual({
      allowed: false,
      retryAfterMs: 50,
      remaining: 0,
    });
  });

  it('falls back to the default rate for invalid settings', async () => {
    const { service, eval_ } = build([1, 0, 0]);
    await service.tryAcquire('chan-1', Number.NaN);
    expect(eval_.mock.calls[0][3]).toBe('20');
  });
});
