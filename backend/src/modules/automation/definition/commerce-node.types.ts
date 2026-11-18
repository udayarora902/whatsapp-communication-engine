import { CommonNodeConfig } from './workflow-definition.types';

export const WAIT_FOR_REPLY_TIMEOUT_EDGE = 'timeout';
export const MAX_REPLY_IDS = 10;

// Pauses until the same contact taps one of the listed reply ids (button, list or template quick
// reply). The unlabeled edge is followed on a matching reply, the "timeout" edge otherwise. The
// reply lands in context.reply ({ kind, id, title }) for branch nodes.
export interface WaitForReplyConfig extends CommonNodeConfig {
  replyIds: string[];
  timeoutSeconds: number;
  // When true (the default) a reply quoting an older message does not count, which keeps two
  // concurrent flows for the same contact from consuming each other's replies.
  matchRepliedMessage?: boolean;
}

// Shared by the Shopify order nodes. integrationId defaults to event.payload.integrationId and
// then to the organization's only connected store; orderId defaults to event.payload.orderId.
export interface ShopifyOrderNodeConfig extends CommonNodeConfig {
  integrationId?: string;
  orderId?: string;
}

export interface ShopifyTagOrderConfig extends ShopifyOrderNodeConfig {
  tags: string[];
}

export interface ShopifyCancelOrderConfig extends ShopifyOrderNodeConfig {
  reason?: 'customer' | 'inventory' | 'fraud' | 'declined' | 'other';
  tags?: string[];
}

export interface ShopifyAddNoteConfig extends ShopifyOrderNodeConfig {
  note: string;
}

export interface ShopifyCreateDiscountConfig extends CommonNodeConfig {
  integrationId?: string;
  title: string;
  percentage?: number;
  fixedAmount?: number;
  expiresInHours: number;
  prefix?: string;
  saveAs: string;
}

export interface RazorpayPaymentLinkConfig extends CommonNodeConfig {
  integrationId?: string;
  // Templates rendered against the context; defaults read the order event payload.
  amount?: string;
  currency?: string;
  orderId?: string;
  discountPercent?: number;
  description?: string;
  expiresInHours?: number;
  callbackUrl?: string;
  saveAs: string;
}
