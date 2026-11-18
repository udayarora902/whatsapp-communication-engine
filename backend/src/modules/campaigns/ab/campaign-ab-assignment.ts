import { createHash } from 'node:crypto';

export interface AssignmentVariant {
  key: string;
  weight: number;
}

const UINT32_RANGE = 2 ** 32;

// Deterministic split of an audience. The SHA-256 of campaign and contact gives two independent
// uniform numbers: the first decides test cohort versus holdout, the second picks a variant by
// cumulative weight. Re-running orchestration therefore always yields the same assignment.
export function assignVariant(
  campaignId: string,
  contactId: string,
  testAudiencePercent: number,
  variants: AssignmentVariant[],
): string | null {
  if (variants.length === 0) {
    return null;
  }
  const digest = createHash('sha256').update(`${campaignId}:${contactId}`).digest();
  const cohort = digest.readUInt32BE(0) / UINT32_RANGE;
  if (cohort >= testAudiencePercent / 100) {
    return null;
  }
  const ordered = [...variants].sort((a, b) => a.key.localeCompare(b.key));
  const total = ordered.reduce((sum, v) => sum + Math.max(0, v.weight), 0);
  if (total <= 0) {
    return ordered[0].key;
  }
  const pick = (digest.readUInt32BE(4) / UINT32_RANGE) * total;
  let cumulative = 0;
  for (const variant of ordered) {
    cumulative += Math.max(0, variant.weight);
    if (pick < cumulative) {
      return variant.key;
    }
  }
  return ordered[ordered.length - 1].key;
}
