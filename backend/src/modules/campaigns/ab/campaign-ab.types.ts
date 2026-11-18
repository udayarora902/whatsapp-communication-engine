import { EVENTS } from '../../../common/events/event-names';
export const AB_VARIANT_KEYS = ['A', 'B', 'C', 'D', 'E'] as const;
export type AbVariantKey = (typeof AB_VARIANT_KEYS)[number];

export const AB_WINNER_METRICS = [
  'read_rate',
  'click_rate',
  'reply_rate',
  'conversion_rate',
] as const;
export type AbWinnerMetric = (typeof AB_WINNER_METRICS)[number];

export const AB_MIN_VARIANTS = 2;
export const AB_MAX_VARIANTS = 5;
export const AB_MIN_TEST_PERCENT = 5;
export const AB_MAX_TEST_PERCENT = 50;
export const AB_MIN_DECIDE_MINUTES = 15;
export const AB_MAX_DECIDE_MINUTES = 2880;
// A variant needs this many delivered messages before its rates are trusted for the decision.
export const AB_MIN_SAMPLE = 30;
export const AB_SIGNIFICANCE_LEVEL = 0.05;

export const AB_WINNER_SELECTED_EVENT = EVENTS.CAMPAIGN_AB_WINNER_SELECTED;

// Stored in Campaign.abTest. Variants live in campaign_variants; the two timestamps are written by
// the decision flow so retries can tell how far a previous attempt got.
export interface AbTestConfig {
  enabled: boolean;
  testAudiencePercent: number;
  winnerMetric: AbWinnerMetric;
  decideAfterMinutes: number;
  autoSendWinner: boolean;
  decideAt?: string;
  holdoutReleasedAt?: string;
}

export interface AbDecideJobData {
  organizationId: string;
  campaignId: string;
}

export interface StatsJobData {
  organizationId: string;
  campaignId: string;
}

// Returns the config only when the campaign really runs an A/B test.
export function readAbConfig(raw: unknown): AbTestConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const config = raw as Partial<AbTestConfig>;
  if (config.enabled !== true) {
    return null;
  }
  return config as AbTestConfig;
}

export function isHoldoutReleased(config: AbTestConfig | null): boolean {
  return !!config?.holdoutReleasedAt;
}

// BullMQ accepts a colon in custom ids only when the id splits into exactly three parts.
export function abDecideJobId(campaignId: string, suffix?: string): string {
  return `campaign:${campaignId}:ab-decide${suffix ? `-${suffix}` : ''}`;
}

export function statsJobId(campaignId: string, bucket: number): string {
  return `campaign:${campaignId}:stats-${bucket}`;
}
