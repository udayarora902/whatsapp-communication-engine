import { randomUUID } from 'node:crypto';
import { assignVariant } from './campaign-ab-assignment';

const campaignId = '0b6d7c1e-5a52-4b8a-9d55-0d5f6f1f2a10';

function contactIds(count: number): string[] {
  // Fixed ids keep the distribution test reproducible; random ids exercise the same code path below.
  return Array.from(
    { length: count },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  );
}

describe('assignVariant', () => {
  const variants = [
    { key: 'A', weight: 50 },
    { key: 'B', weight: 30 },
    { key: 'C', weight: 20 },
  ];

  it('puts testAudiencePercent of the audience in the test cohort split by weight', () => {
    const counts: Record<string, number> = { A: 0, B: 0, C: 0, holdout: 0 };
    for (const id of contactIds(10_000)) {
      counts[assignVariant(campaignId, id, 20, variants) ?? 'holdout'] += 1;
    }
    const tested = counts.A + counts.B + counts.C;
    expect(tested / 10_000).toBeGreaterThan(0.18);
    expect(tested / 10_000).toBeLessThan(0.22);
    expect(counts.A / tested).toBeGreaterThan(0.46);
    expect(counts.A / tested).toBeLessThan(0.54);
    expect(counts.B / tested).toBeGreaterThan(0.26);
    expect(counts.B / tested).toBeLessThan(0.34);
    expect(counts.C / tested).toBeGreaterThan(0.16);
    expect(counts.C / tested).toBeLessThan(0.24);
  });

  it('is stable across runs and independent of variant order', () => {
    const ids = Array.from({ length: 500 }, () => randomUUID());
    const first = ids.map((id) => assignVariant(campaignId, id, 50, variants));
    const second = ids.map((id) => assignVariant(campaignId, id, 50, [...variants].reverse()));
    expect(second).toEqual(first);
  });

  it('assigns differently for another campaign', () => {
    const ids = contactIds(1_000);
    const a = ids.map((id) => assignVariant(campaignId, id, 50, variants));
    const b = ids.map((id) => assignVariant(randomUUID(), id, 50, variants));
    expect(a.filter((key, i) => key !== b[i]).length).toBeGreaterThan(300);
  });

  it('handles the bounds of the test cohort and empty variant lists', () => {
    const ids = contactIds(2_000);
    const atFive = ids.filter((id) => assignVariant(campaignId, id, 5, variants) !== null).length;
    expect(atFive / 2_000).toBeGreaterThan(0.03);
    expect(atFive / 2_000).toBeLessThan(0.07);
    expect(assignVariant(campaignId, ids[0], 50, [])).toBeNull();
  });
});
