import { computeSlaDueAt, isResolutionBreached, isSlaBreached } from './sla';

describe('SLA due computation', () => {
  const from = new Date('2026-01-01T00:00:00Z');

  it('adds the configured minutes to the start time', () => {
    expect(computeSlaDueAt(from, 30)?.toISOString()).toBe('2026-01-01T00:30:00.000Z');
    expect(computeSlaDueAt(from, 1.5)?.getTime()).toBe(from.getTime() + 90_000);
  });

  it('returns null when no usable SLA is configured', () => {
    expect(computeSlaDueAt(from, null)).toBeNull();
    expect(computeSlaDueAt(from, undefined)).toBeNull();
    expect(computeSlaDueAt(from, 0)).toBeNull();
    expect(computeSlaDueAt(from, -5)).toBeNull();
    expect(computeSlaDueAt(from, Number.NaN)).toBeNull();
  });

  it('detects breaches only for open, unanswered, unflagged conversations', () => {
    const now = new Date('2026-01-01T01:00:00Z');
    const base = {
      slaDueAt: new Date('2026-01-01T00:30:00Z'),
      firstResponseAt: null,
      status: 'OPEN' as const,
      metadata: {},
    };
    expect(isSlaBreached(base, now)).toBe(true);
    expect(isSlaBreached({ ...base, firstResponseAt: now }, now)).toBe(false);
    expect(isSlaBreached({ ...base, status: 'RESOLVED' }, now)).toBe(false);
    expect(isSlaBreached({ ...base, metadata: { slaBreachedAt: 'x' } }, now)).toBe(false);
    expect(isSlaBreached({ ...base, firstResponseBreachedAt: now }, now)).toBe(false);
    expect(isSlaBreached({ ...base, slaDueAt: null }, now)).toBe(false);
    expect(isSlaBreached(base, new Date('2026-01-01T00:10:00Z'))).toBe(false);
  });

  it('detects resolution breaches for every unresolved status exactly once', () => {
    const now = new Date('2026-01-02T00:00:00Z');
    const base = {
      resolutionDueAt: new Date('2026-01-01T12:00:00Z'),
      resolutionBreachedAt: null,
      resolvedAt: null,
      status: 'OPEN' as const,
    };
    expect(isResolutionBreached(base, now)).toBe(true);
    expect(isResolutionBreached({ ...base, status: 'PENDING' }, now)).toBe(true);
    expect(isResolutionBreached({ ...base, status: 'SNOOZED' }, now)).toBe(true);
    expect(isResolutionBreached({ ...base, status: 'RESOLVED' }, now)).toBe(false);
    expect(isResolutionBreached({ ...base, resolvedAt: now }, now)).toBe(false);
    expect(isResolutionBreached({ ...base, resolutionBreachedAt: now }, now)).toBe(false);
    expect(isResolutionBreached({ ...base, resolutionDueAt: null }, now)).toBe(false);
    expect(isResolutionBreached(base, new Date('2026-01-01T06:00:00Z'))).toBe(false);
  });
});
