export const LINK_EVENTS = {
  CLICKED: 'link.clicked',
  CONVERSION: 'link.conversion',
} as const;

export interface LinkClickJobData {
  clickId: string;
  code: string;
  ipHash: string | null;
  userAgent: string | null;
  referer: string | null;
  clickedAt: string;
}

export interface LinkClickedPayload extends Record<string, unknown> {
  linkId: string;
  campaignId: string;
  contactId: string;
  variantKey: string | null;
  messageId: string | null;
  firstClick: boolean;
}

export interface LinkConversionPayload extends Record<string, unknown> {
  campaignId: string;
  contactId: string;
  orderId: string;
  revenueMinor: number;
  currency: string | null;
}

export const REDIRECT_CACHE_TTL_SECONDS = 600;
export const MISSING_CACHE_TTL_SECONDS = 60;
export const USER_AGENT_MAX = 512;
export const REFERER_MAX = 1024;

export function redirectCacheKey(code: string): string[] {
  return ['links', 'redirect', code];
}
