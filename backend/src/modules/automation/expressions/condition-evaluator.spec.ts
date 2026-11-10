import { EvaluationContext } from './condition.types';
import {
  evaluateCondition,
  evaluateConditionSync,
  evaluateRuleSync,
  validateConditionGroup,
} from './condition-evaluator';
import { isSafeRegexPattern, looseEquals } from './operators';
import { resolvePath } from './path-resolver';

const ctx: EvaluationContext = {
  contact: {
    id: 'c1',
    tags: ['VIP', 'repeat'],
    attributes: { city: 'Mumbai', score: '42', empty: '' },
  },
  event: {
    name: 'order.created',
    payload: { amount: 1500, items: ['a', 'b'], placed: '2026-01-10T00:00:00Z' },
  },
  context: { http: { status: 200 } },
  execution: { id: 'e1', startedAt: '2026-01-01T00:00:00Z' },
  now: '2026-01-15T00:00:00Z',
};

const rule = (left: string, operator: string, right?: unknown) =>
  evaluateRuleSync({ left, operator: operator as never, right }, ctx);

describe('path resolver', () => {
  it('resolves nested paths and array indexes', () => {
    expect(resolvePath(ctx, 'contact.attributes.city')).toBe('Mumbai');
    expect(resolvePath(ctx, 'event.payload.items.1')).toBe('b');
    expect(resolvePath(ctx, 'contact.missing.deep')).toBeUndefined();
  });
  it('rejects prototype paths', () => {
    expect(resolvePath(ctx, 'contact.__proto__')).toBeUndefined();
    expect(resolvePath(ctx, 'constructor.name')).toBeUndefined();
  });
});

describe('operators', () => {
  it('eq and neq with coercion', () => {
    expect(rule('contact.attributes.city', 'eq', 'Mumbai')).toBe(true);
    expect(rule('contact.attributes.score', 'eq', 42)).toBe(true);
    expect(rule('contact.attributes.city', 'neq', 'Delhi')).toBe(true);
    expect(looseEquals(true, 'TRUE')).toBe(true);
    expect(looseEquals(null, '')).toBe(true);
    expect(looseEquals(null, 0)).toBe(false);
  });
  it('ordered comparisons on numbers and dates', () => {
    expect(rule('event.payload.amount', 'gt', '1000')).toBe(true);
    expect(rule('event.payload.amount', 'gte', 1500)).toBe(true);
    expect(rule('event.payload.amount', 'lt', 1000)).toBe(false);
    expect(rule('event.payload.amount', 'lte', 1500)).toBe(true);
    expect(rule('event.payload.placed', 'lt', { path: 'now' })).toBe(true);
    expect(rule('contact.attributes.city', 'gt', 5)).toBe(false);
  });
  it('string and list operators', () => {
    expect(rule('contact.attributes.city', 'contains', 'mum')).toBe(true);
    expect(rule('contact.attributes.city', 'not_contains', 'del')).toBe(true);
    expect(rule('event.payload.items', 'contains', 'a')).toBe(true);
    expect(rule('contact.attributes.city', 'starts_with', 'MU')).toBe(true);
    expect(rule('contact.attributes.city', 'in', ['Delhi', 'Mumbai'])).toBe(true);
    expect(rule('contact.attributes.city', 'in', 'Delhi, Mumbai')).toBe(true);
    expect(rule('contact.attributes.city', 'not_in', ['Pune'])).toBe(true);
  });
  it('presence operators', () => {
    expect(rule('contact.attributes.city', 'is_set')).toBe(true);
    expect(rule('contact.attributes.empty', 'is_set')).toBe(false);
    expect(rule('contact.attributes.nope', 'is_not_set')).toBe(true);
  });
  it('regex operator with safety caps', () => {
    expect(rule('contact.attributes.city', 'matches_regex', '^mum')).toBe(true);
    expect(rule('contact.attributes.city', 'matches_regex', '(a+)+$')).toBe(false);
    expect(isSafeRegexPattern('(a+)+')).toBe(false);
    expect(isSafeRegexPattern('a'.repeat(201))).toBe(false);
    expect(isSafeRegexPattern('(\\d)\\1')).toBe(false);
    expect(isSafeRegexPattern('^[a-z]+@x\\.com$')).toBe(true);
  });
  it('tag operators', () => {
    expect(rule('contact', 'has_tag', 'vip')).toBe(true);
    expect(rule('contact', 'not_has_tag', 'churned')).toBe(true);
  });
  it('path references on the right side', () => {
    expect(rule('context.http.status', 'eq', { path: 'context.http.status' })).toBe(true);
  });
  it('sync evaluation refuses in_segment', () => {
    expect(() => rule('contact.id', 'in_segment', 's1')).toThrow();
  });
});

describe('groups', () => {
  it('combines and/or with nested groups', () => {
    const group = {
      combinator: 'and' as const,
      rules: [{ left: 'contact.attributes.city', operator: 'eq' as const, right: 'Mumbai' }],
      groups: [
        {
          combinator: 'or' as const,
          rules: [
            { left: 'event.payload.amount', operator: 'lt' as const, right: 10 },
            { left: 'contact', operator: 'has_tag' as const, right: 'VIP' },
          ],
        },
      ],
    };
    expect(evaluateConditionSync(group, ctx)).toBe(true);
  });
  it('in_segment uses the async hook', async () => {
    const hooks = { isSegmentMember: jest.fn().mockResolvedValue(true) };
    const result = await evaluateCondition(
      {
        combinator: 'and',
        rules: [{ left: 'contact.id', operator: 'in_segment', right: 'seg-1' }],
      },
      ctx,
      hooks,
    );
    expect(result).toBe(true);
    expect(hooks.isSegmentMember).toHaveBeenCalledWith('seg-1', 'c1');
  });
  it('validates structure with readable messages', () => {
    expect(
      validateConditionGroup({ combinator: 'xor', rules: [{ left: '1bad', operator: 'nope' }] }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('combinator'),
        expect.stringContaining('left'),
      ]),
    );
    expect(
      validateConditionGroup({ combinator: 'and', rules: [{ left: 'a.b', operator: 'eq' }] }),
    ).toEqual([expect.stringContaining('right is required')]);
  });
});
