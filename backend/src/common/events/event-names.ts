export const EVENTS = {
  CONTACT_CREATED: 'contact.created',
  CONTACT_UPDATED: 'contact.updated',
  CONTACT_TAG_ADDED: 'contact.tag_added',
  CONTACT_TAG_REMOVED: 'contact.tag_removed',
  CONTACT_OPTED_OUT: 'contact.opted_out',
  MESSAGE_RECEIVED: 'message.received',
  MESSAGE_SENT: 'message.sent',
  MESSAGE_STATUS_UPDATED: 'message.status_updated',
  MESSAGE_FAILED: 'message.failed',
  CONVERSATION_CREATED: 'conversation.created',
  CONVERSATION_ASSIGNED: 'conversation.assigned',
  CONVERSATION_RESOLVED: 'conversation.resolved',
  CONVERSATION_UPDATED: 'conversation.updated',
  CAMPAIGN_STARTED: 'campaign.started',
  CAMPAIGN_COMPLETED: 'campaign.completed',
  CAMPAIGN_RECIPIENT_UPDATED: 'campaign.recipient_updated',
  WORKFLOW_EXECUTION_STARTED: 'workflow.execution_started',
  WORKFLOW_EXECUTION_FINISHED: 'workflow.execution_finished',
  ORDER_CREATED: 'order.created',
  ORDER_DELIVERED: 'order.delivered',
  PAYMENT_FAILED: 'payment.failed',
  CART_ABANDONED: 'cart.abandoned',
  CHANNEL_STATUS_CHANGED: 'channel.status_changed',
  TEMPLATE_STATUS_CHANGED: 'template.status_changed',
  AI_ESCALATION_REQUESTED: 'ai.escalation_requested',
  USAGE_RECORDED: 'usage.recorded',
  WEBHOOK_INBOUND_RECEIVED: 'webhook.inbound_received',
  LINK_CLICKED: 'link.clicked',
  LINK_CONVERSION: 'link.conversion',
  CAMPAIGN_AB_WINNER_SELECTED: 'campaign.ab_winner_selected',
  WHATSAPP_FLOW_COMPLETED: 'whatsapp_flow.completed',
  CONVERSATION_AD_REFERRAL: 'conversation.ad_referral',
  AD_CONVERSION: 'ad.conversion',
} as const;

export type KnownEventName = (typeof EVENTS)[keyof typeof EVENTS];

// Domains may emit additional namespaced events (for example "notification.created") without editing this file.
export type EventName = KnownEventName | (string & { readonly __brand?: never });

export interface DomainEvent<T = Record<string, unknown>> {
  name: EventName;
  organizationId: string;
  occurredAt: string;
  payload: T;
}

export const PUBLIC_WEBHOOK_EVENTS: KnownEventName[] = [
  EVENTS.CONTACT_CREATED,
  EVENTS.CONTACT_UPDATED,
  EVENTS.MESSAGE_RECEIVED,
  EVENTS.MESSAGE_SENT,
  EVENTS.MESSAGE_STATUS_UPDATED,
  EVENTS.MESSAGE_FAILED,
  EVENTS.CONVERSATION_CREATED,
  EVENTS.CONVERSATION_ASSIGNED,
  EVENTS.CONVERSATION_RESOLVED,
  EVENTS.CAMPAIGN_STARTED,
  EVENTS.CAMPAIGN_COMPLETED,
  EVENTS.WORKFLOW_EXECUTION_FINISHED,
  EVENTS.LINK_CLICKED,
  EVENTS.LINK_CONVERSION,
  EVENTS.CAMPAIGN_AB_WINNER_SELECTED,
  EVENTS.WHATSAPP_FLOW_COMPLETED,
  EVENTS.CONVERSATION_AD_REFERRAL,
  EVENTS.AD_CONVERSION,
];
