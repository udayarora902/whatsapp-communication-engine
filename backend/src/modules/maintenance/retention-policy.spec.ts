import {
  cutoff,
  deleteInBatches,
  isValidMessagesDays,
  readOrganizationRetention,
} from './retention-policy';

describe('deleteInBatches', () => {
  it('loops until a short batch and pauses between full batches', async () => {
    const remaining = [5, 5, 2];
    const sleeps: number[] = [];
    const total = await deleteInBatches(
      async (limit) => {
        expect(limit).toBe(5);
        return remaining.shift() ?? 0;
      },
      { batchSize: 5, pauseMs: 10 },
      async (ms) => {
        sleeps.push(ms);
      },
    );
    expect(total).toBe(12);
    expect(sleeps).toEqual([10, 10]);
  });

  it('stops immediately when nothing matches', async () => {
    const step = jest.fn().mockResolvedValue(0);
    expect(await deleteInBatches(step, { batchSize: 100, pauseMs: 0 })).toBe(0);
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('respects maxBatches as a safety valve', async () => {
    const step = jest.fn().mockResolvedValue(10);
    const total = await deleteInBatches(step, { batchSize: 10, pauseMs: 0, maxBatches: 3 });
    expect(total).toBe(30);
    expect(step).toHaveBeenCalledTimes(3);
  });
});

describe('retention settings parsing', () => {
  it('computes cutoffs in whole days', () => {
    const now = new Date('2026-03-31T03:00:00Z');
    expect(cutoff(now, 30).toISOString()).toBe('2026-03-01T03:00:00.000Z');
  });

  it('accepts integer message retention within bounds only', () => {
    expect(isValidMessagesDays(30)).toBe(true);
    expect(isValidMessagesDays(3650)).toBe(true);
    expect(isValidMessagesDays(29)).toBe(false);
    expect(isValidMessagesDays(3651)).toBe(false);
    expect(isValidMessagesDays(45.5)).toBe(false);
    expect(isValidMessagesDays('90')).toBe(false);
  });

  it('reads the organization override and ignores invalid values', () => {
    expect(readOrganizationRetention({ retention: { messagesDays: 90 } })).toEqual({
      messagesDays: 90,
    });
    expect(readOrganizationRetention({ retention: { messagesDays: 1 } })).toEqual({});
    expect(readOrganizationRetention(null)).toEqual({});
    expect(readOrganizationRetention({ billing: {} })).toEqual({});
  });
});
