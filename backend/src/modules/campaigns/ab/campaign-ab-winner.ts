import { AB_MIN_SAMPLE, AbWinnerMetric } from './campaign-ab.types';

export interface VariantCounts {
  key: string;
  assigned: number;
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  replied: number;
  converted: number;
  revenueMinor: number;
}

export interface VariantMetrics extends VariantCounts {
  readRate: number;
  clickRate: number;
  replyRate: number;
  conversionRate: number;
}

export interface WinnerDecision {
  winnerKey: string;
  metric: AbWinnerMetric;
  // True when no variant reached the minimum sample and the pick used every variant instead.
  lowSample: boolean;
  eligibleKeys: string[];
}

const METRIC_NUMERATOR: Record<AbWinnerMetric, keyof VariantCounts> = {
  read_rate: 'read',
  click_rate: 'clicked',
  reply_rate: 'replied',
  conversion_rate: 'converted',
};

const EPSILON = 1e-12;

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function rounded(value: number): number {
  return Math.round(value * 10000) / 10000;
}

// Every rate is measured against delivered messages, because a message that never arrived cannot
// be read, clicked, replied to or convert.
export function computeVariantMetrics(counts: VariantCounts): VariantMetrics {
  return {
    ...counts,
    readRate: rounded(ratio(counts.read, counts.delivered)),
    clickRate: rounded(ratio(counts.clicked, counts.delivered)),
    replyRate: rounded(ratio(counts.replied, counts.delivered)),
    conversionRate: rounded(ratio(counts.converted, counts.delivered)),
  };
}

export function metricSuccesses(counts: VariantCounts, metric: AbWinnerMetric): number {
  return counts[METRIC_NUMERATOR[metric]] as number;
}

function exactRate(counts: VariantCounts, metric: AbWinnerMetric): number {
  return ratio(metricSuccesses(counts, metric), counts.delivered);
}

// Orders variants best first: the winner metric, then read rate, then the variant key so the result
// never depends on input order. Unrounded rates are compared so near ties are resolved by data.
export function rankVariants(variants: VariantCounts[], metric: AbWinnerMetric): VariantCounts[] {
  return [...variants].sort((a, b) => {
    const byMetric = exactRate(b, metric) - exactRate(a, metric);
    if (Math.abs(byMetric) > EPSILON) {
      return byMetric;
    }
    const byRead = exactRate(b, 'read_rate') - exactRate(a, 'read_rate');
    if (Math.abs(byRead) > EPSILON) {
      return byRead;
    }
    return a.key.localeCompare(b.key);
  });
}

// Variants below the minimum delivered sample cannot win while another variant has enough data.
// When none has, the campaign still needs a winner, so all variants compete and lowSample is set.
export function selectWinner(
  variants: VariantCounts[],
  metric: AbWinnerMetric,
  minSample = AB_MIN_SAMPLE,
): WinnerDecision | null {
  if (variants.length === 0) {
    return null;
  }
  const eligible = variants.filter((v) => v.delivered >= minSample);
  const pool = eligible.length > 0 ? eligible : variants;
  const [winner] = rankVariants(pool, metric);
  return {
    winnerKey: winner.key,
    metric,
    lowSample: eligible.length === 0,
    eligibleKeys: eligible.map((v) => v.key).sort(),
  };
}
