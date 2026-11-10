import { validateSegmentRules } from './segment-rule.validator';

function errorsOf(input: unknown): string[] {
  const result = validateSegmentRules(input);
  return result.ok ? [] : result.errors;
}

describe('validateSegmentRules', () => {
  it('accepts a well formed nested rule set', () => {
    const result = validateSegmentRules({
      combinator: 'and',
      conditions: [
        { field: 'optInStatus', operator: 'eq', value: 'OPTED_IN' },
        { field: 'tag', operator: 'has_tag', value: 'vip' },
        { field: 'attribute', attributeKey: 'plan', operator: 'in', value: ['pro', 'team'] },
        { field: 'lastMessageAt', operator: 'within_days', value: 30 },
        { field: 'lifetimeValue', operator: 'between', value: [100, 500] },
        { field: 'email', operator: 'is_set' },
      ],
      groups: [
        { combinator: 'or', conditions: [{ field: 'city', operator: 'contains', value: 'pune' }] },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects non-object input', () => {
    expect(errorsOf('nope')).toEqual(['rules must be an object with combinator and conditions']);
  });

  it('reports bad combinator, field and operator with paths', () => {
    expect(
      errorsOf({ combinator: 'xor', conditions: [{ field: 'nope', operator: 'eq', value: 1 }] }),
    ).toEqual([
      'rules.combinator must be one of and, or',
      expect.stringContaining('rules.conditions[0].field must be one of'),
    ]);
    expect(
      errorsOf({
        combinator: 'and',
        conditions: [{ field: 'email', operator: 'like', value: 'x' }],
      }),
    ).toEqual([expect.stringContaining('rules.conditions[0].operator must be one of')]);
  });

  it('rejects operators that do not fit the field kind', () => {
    expect(
      errorsOf({
        combinator: 'and',
        conditions: [{ field: 'orderCount', operator: 'contains', value: 'x' }],
      }),
    ).toEqual([
      'rules.conditions[0]: operator contains is not allowed for field orderCount; use eq, neq, gt, gte, lt, lte, between, in, not_in',
    ]);
  });

  it('validates values per operator', () => {
    const errors = errorsOf({
      combinator: 'and',
      conditions: [
        { field: 'email', operator: 'is_set', value: 'x' },
        { field: 'email', operator: 'eq' },
        { field: 'optInStatus', operator: 'in', value: [] },
        { field: 'optInStatus', operator: 'eq', value: 'MAYBE' },
        { field: 'createdAt', operator: 'between', value: ['2024-01-01'] },
        { field: 'createdAt', operator: 'within_days', value: -1 },
        { field: 'orderCount', operator: 'gt', value: 'five' },
        { field: 'createdAt', operator: 'gt', value: 'not-a-date' },
        { field: 'attribute', operator: 'eq', value: 1 },
        { field: 'city', attributeKey: 'x', operator: 'eq', value: 'Pune' },
        { field: 'tag', operator: 'has_tag', value: '' },
      ],
    });
    expect(errors).toEqual([
      'rules.conditions[0].value must be omitted for is_set',
      'rules.conditions[1].value is required for eq',
      'rules.conditions[2].value must be a non-empty array of at most 200 items for in',
      'rules.conditions[3].value must be one of UNKNOWN, OPTED_IN, OPTED_OUT',
      'rules.conditions[4].value must be a two element array [from, to] for between',
      'rules.conditions[5].value must be a whole number of days for within_days',
      'rules.conditions[6].value must be a number for field orderCount',
      'rules.conditions[7].value must be an ISO 8601 date for gt on createdAt',
      'rules.conditions[8].attributeKey is required for attribute conditions and must be a simple key',
      'rules.conditions[9].attributeKey is only valid when field is attribute',
      'rules.conditions[10].value must be a tag id or tag name for has_tag',
    ]);
  });

  it('enforces nesting depth and condition count', () => {
    const deep = {
      combinator: 'and',
      conditions: [],
      groups: [
        {
          combinator: 'and',
          conditions: [],
          groups: [
            { combinator: 'and', conditions: [], groups: [{ combinator: 'or', conditions: [] }] },
          ],
        },
      ],
    };
    expect(errorsOf(deep)).toEqual([
      'rules.groups[0].groups[0].groups[0]: groups are nested deeper than 3 levels',
    ]);
    const many = {
      combinator: 'or',
      conditions: Array.from({ length: 51 }, () => ({ field: 'city', operator: 'eq', value: 'x' })),
    };
    expect(errorsOf(many)).toEqual(['rules contain 51 conditions; the maximum is 50']);
  });

  it('flags unknown keys', () => {
    expect(errorsOf({ combinator: 'and', conditions: [], extra: 1 })).toEqual([
      'rules has unknown keys: extra',
    ]);
  });
});
