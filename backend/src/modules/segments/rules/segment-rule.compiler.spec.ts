import { Prisma } from '@prisma/client';
import { compileSegmentRules, escapeLike } from './segment-rule.compiler';

const organizationId = 'org-1';
const now = new Date('2024-06-15T00:00:00.000Z');
const tagId = '6f1c2b1e-0d2a-4f0f-9d3c-7a9b2b5c1d2e';

describe('compileSegmentRules', () => {
  it('compiles an empty group to an empty filter', () => {
    expect(compileSegmentRules({ combinator: 'and', conditions: [] }, { organizationId })).toEqual(
      {},
    );
  });

  it('compiles string, enum, number and date conditions', () => {
    const where = compileSegmentRules(
      {
        combinator: 'and',
        conditions: [
          { field: 'email', operator: 'contains', value: 'gmail' },
          { field: 'city', operator: 'in', value: ['Pune', 'Mumbai'] },
          { field: 'country', operator: 'is_not_set' },
          { field: 'optInStatus', operator: 'neq', value: 'OPTED_OUT' },
          { field: 'orderCount', operator: 'between', value: [2, 5] },
          { field: 'lifetimeValue', operator: 'gte', value: 100 },
          { field: 'createdAt', operator: 'within_days', value: 7 },
          { field: 'lastOrderAt', operator: 'older_than_days', value: 30 },
          { field: 'lastMessageAt', operator: 'between', value: ['2024-01-01', '2024-02-01'] },
        ],
      },
      { organizationId, now },
    );
    expect(where).toEqual({
      AND: [
        { email: { contains: 'gmail', mode: 'insensitive' } },
        { city: { in: ['Pune', 'Mumbai'], mode: 'insensitive' } },
        { country: null },
        { optInStatus: { not: 'OPTED_OUT' } },
        { orderCount: { gte: 2, lte: 5 } },
        { lifetimeValue: { gte: 100 } },
        { createdAt: { gte: new Date('2024-06-08T00:00:00.000Z') } },
        { lastOrderAt: { lt: new Date('2024-05-16T00:00:00.000Z') } },
        { lastMessageAt: { gte: new Date('2024-01-01'), lte: new Date('2024-02-01') } },
      ],
    });
  });

  it('compiles tag conditions by id or by name', () => {
    const where = compileSegmentRules(
      {
        combinator: 'or',
        conditions: [
          { field: 'tag', operator: 'has_tag', value: tagId },
          { field: 'tag', operator: 'not_has_tag', value: 'vip' },
        ],
      },
      { organizationId },
    );
    expect(where).toEqual({
      OR: [
        { tagAssignments: { some: { tagId } } },
        { tagAssignments: { none: { tag: { organizationId, name: 'vip' } } } },
      ],
    });
  });

  it('compiles attribute conditions to JSON path filters', () => {
    const where = compileSegmentRules(
      {
        combinator: 'and',
        conditions: [
          { field: 'attribute', attributeKey: 'plan', operator: 'eq', value: 'pro' },
          { field: 'attribute', attributeKey: 'score', operator: 'gt', value: 10 },
          { field: 'attribute', attributeKey: 'plan', operator: 'in', value: ['a', 'b'] },
          { field: 'attribute', attributeKey: 'nick', operator: 'starts_with', value: 'A' },
          { field: 'attribute', attributeKey: 'plan', operator: 'is_set' },
        ],
      },
      { organizationId },
    );
    expect(where).toEqual({
      AND: [
        { attributes: { path: ['plan'], equals: 'pro' } },
        { attributes: { path: ['score'], gt: 10 } },
        {
          OR: [
            { attributes: { path: ['plan'], equals: 'a' } },
            { attributes: { path: ['plan'], equals: 'b' } },
          ],
        },
        { attributes: { path: ['nick'], string_starts_with: 'A', mode: 'insensitive' } },
        {
          NOT: {
            OR: [
              { attributes: { path: ['plan'], equals: Prisma.DbNull } },
              { attributes: { path: ['plan'], equals: Prisma.JsonNull } },
            ],
          },
        },
      ],
    });
  });

  it('nests groups and collapses single-condition groups', () => {
    const where = compileSegmentRules(
      {
        combinator: 'and',
        conditions: [{ field: 'optInStatus', operator: 'eq', value: 'OPTED_IN' }],
        groups: [
          {
            combinator: 'or',
            conditions: [
              { field: 'city', operator: 'eq', value: 'Pune' },
              { field: 'city', operator: 'eq', value: 'Delhi' },
            ],
          },
          { combinator: 'and', conditions: [{ field: 'email', operator: 'is_set' }] },
          { combinator: 'and', conditions: [] },
        ],
      },
      { organizationId },
    );
    expect(where).toEqual({
      AND: [
        { optInStatus: { equals: 'OPTED_IN' } },
        {
          OR: [
            { city: { equals: 'Pune', mode: 'insensitive' } },
            { city: { equals: 'Delhi', mode: 'insensitive' } },
          ],
        },
        { email: { not: null } },
      ],
    });
  });

  it('escapes LIKE wildcards in text values', () => {
    expect(escapeLike('50%_off\\x')).toBe('50\\%\\_off\\\\x');
    const where = compileSegmentRules(
      {
        combinator: 'and',
        conditions: [
          { field: 'attribute', attributeKey: 'note', operator: 'contains', value: '5%' },
        ],
      },
      { organizationId: 'org' },
    );
    expect(where).toEqual({
      attributes: { path: ['note'], string_contains: '5\\%', mode: 'insensitive' },
    });
  });
});
