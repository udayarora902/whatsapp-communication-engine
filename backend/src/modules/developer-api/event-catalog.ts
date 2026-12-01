import { EVENTS, PUBLIC_WEBHOOK_EVENTS } from '../../common/events/event-names';

// Bumped only for breaking changes to the envelope or to an event payload. Additive fields keep
// the same version, so receivers should ignore unknown keys.
export const WEBHOOK_SCHEMA_VERSION = 1;

export interface EventCatalogEntry {
  type: string;
  description: string;
  schemaVersion: number;
  // Payload of the data field only, kept for backwards compatibility with older clients.
  example: Record<string, unknown>;
  // Complete JSON body exactly as it is POSTed to the endpoint.
  envelopeExample: Record<string, unknown>;
}

const IDS = {
  org: '6f1c2a5e-0d8b-4f43-9a51-2b7c9e3d4a10',
  contact: '0b9d7f62-3c1e-4a8f-b5d2-7e6a1c9f8b34',
  conversation: 'c3e8a1f4-6b2d-4c7a-9e5f-1d0b8a7c6e52',
  message: 'a7f2c9e1-4d6b-48a3-b1e5-9c0d2f7a3b68',
  channel: '5d2b8e4f-1a7c-4e9b-8f3d-6c0a9b2e1d75',
  user: '9e4a1c7d-2f8b-4d5e-a3c6-0b7f1e9d2a83',
  team: 'e1b7d3a9-5c2f-4e8d-9a6b-3f0c8d2e7b91',
  campaign: 'f8c3e6a2-9b1d-4f7e-8c5a-2d0e9b6f3a17',
  workflow: 'b2d9f5c1-7e3a-4b8d-a6f2-1c0e7d9b4a26',
  execution: 'd4a6c8e2-0f9b-4d1a-b7c3-5e2f8a0d6c39',
};

const AT = '2026-11-09T10:15:30.000Z';

const DESCRIPTIONS: Record<string, { description: string; example: Record<string, unknown> }> = {
  [EVENTS.CONTACT_CREATED]: {
    description:
      'A contact was created manually, by import, by an integration or by an inbound message.',
    example: { contactId: IDS.contact, phoneE164: '+919876543210', source: 'shopify' },
  },
  [EVENTS.CONTACT_UPDATED]: {
    description: 'Contact fields, attributes or opt-in status changed.',
    example: { contactId: IDS.contact, changedFields: ['email', 'attributes'] },
  },
  [EVENTS.MESSAGE_RECEIVED]: {
    description: 'An inbound message arrived from a contact.',
    example: {
      messageId: IDS.message,
      conversationId: IDS.conversation,
      contactId: IDS.contact,
      channelId: IDS.channel,
      type: 'TEXT',
    },
  },
  [EVENTS.MESSAGE_SENT]: {
    description: 'An outbound message was accepted by the channel provider.',
    example: {
      messageId: IDS.message,
      conversationId: IDS.conversation,
      contactId: IDS.contact,
      channelId: IDS.channel,
      type: 'TEMPLATE',
    },
  },
  [EVENTS.MESSAGE_STATUS_UPDATED]: {
    description: 'Delivery status of an outbound message changed (delivered, read).',
    example: { messageId: IDS.message, status: 'READ', at: AT },
  },
  [EVENTS.MESSAGE_FAILED]: {
    description: 'An outbound message failed permanently.',
    example: {
      messageId: IDS.message,
      errorCode: '131026',
      errorMessage: 'Message undeliverable',
    },
  },
  [EVENTS.CONVERSATION_CREATED]: {
    description: 'A new conversation was opened.',
    example: { conversationId: IDS.conversation, contactId: IDS.contact, channelId: IDS.channel },
  },
  [EVENTS.CONVERSATION_ASSIGNED]: {
    description: 'A conversation was assigned to an agent or team.',
    example: {
      conversationId: IDS.conversation,
      assigneeId: IDS.user,
      teamId: IDS.team,
      previousAssigneeId: null,
      previousTeamId: null,
      assignedById: IDS.user,
      reason: null,
    },
  },
  [EVENTS.CONVERSATION_RESOLVED]: {
    description: 'A conversation was marked as resolved.',
    example: { conversationId: IDS.conversation, resolvedById: IDS.user, resolvedAt: AT },
  },
  [EVENTS.CAMPAIGN_STARTED]: {
    description: 'A campaign started sending.',
    example: { campaignId: IDS.campaign, recipientCount: 1200 },
  },
  [EVENTS.CAMPAIGN_COMPLETED]: {
    description: 'A campaign finished sending to all recipients.',
    example: { campaignId: IDS.campaign, sent: 1180, failed: 20 },
  },
  [EVENTS.WORKFLOW_EXECUTION_FINISHED]: {
    description: 'An automation workflow execution completed or failed.',
    example: { workflowId: IDS.workflow, executionId: IDS.execution, status: 'COMPLETED' },
  },
  [EVENTS.LINK_CLICKED]: {
    description: 'A customer clicked a tracked link sent in a campaign or automation.',
    example: {
      linkId: '7c1e4b9a-3d2f-4e6a-8b5c-0f9d1a2e3b47',
      campaignId: IDS.campaign,
      contactId: IDS.contact,
      variantKey: 'A',
      messageId: null,
      firstClick: true,
    },
  },
  [EVENTS.LINK_CONVERSION]: {
    description: 'An order was attributed to a campaign by the customer last tracked click.',
    example: {
      campaignId: IDS.campaign,
      contactId: IDS.contact,
      orderId: '5123456789',
      revenueMinor: 249900,
      currency: 'INR',
    },
  },
  [EVENTS.CAMPAIGN_AB_WINNER_SELECTED]: {
    description: 'An A/B test picked a winning variant, automatically or by a manual choice.',
    example: {
      campaignId: IDS.campaign,
      winnerKey: 'B',
      metric: 'click_rate',
      source: 'automatic',
      lowSample: false,
      variants: [
        { key: 'A', delivered: 480, readRate: 0.71, clickRate: 0.09 },
        { key: 'B', delivered: 476, readRate: 0.74, clickRate: 0.13 },
      ],
    },
  },
  [EVENTS.WHATSAPP_FLOW_COMPLETED]: {
    description: 'A customer submitted a WhatsApp Flow form.',
    example: {
      flowId: '2c7e9a41-5b3d-4f8e-a6c2-9d1b0e7f3a58',
      responseId: '8a1d6f3c-2e9b-4c7a-b5d4-0f3e9a2c6b17',
      contactId: IDS.contact,
      conversationId: IDS.conversation,
      fields: { full_name: 'Asha Rao', preferred_date: '2026-12-05' },
    },
  },
  [EVENTS.CONVERSATION_AD_REFERRAL]: {
    description: 'A conversation started from a Click to WhatsApp ad or post.',
    example: {
      conversationId: IDS.conversation,
      contactId: IDS.contact,
      sourceId: '120210000000000001',
      sourceType: 'ad',
      ctwaClid: 'ARAkLkA8rmlFeiCktEJQ',
    },
  },
  [EVENTS.AD_CONVERSION]: {
    description:
      'An order was credited to the Click to WhatsApp ad that most recently started a conversation with the buyer.',
    example: {
      sourceId: '120210000000000001',
      conversationId: IDS.conversation,
      contactId: IDS.contact,
      orderId: '5012345678901',
      revenueMinor: 149950,
      currency: 'INR',
    },
  },
};

export function envelopeExample(type: string, data: Record<string, unknown>) {
  return {
    id: '3b8e1f6a-2c9d-4a7e-b5f1-8d0c6e2a9f47',
    type,
    schemaVersion: WEBHOOK_SCHEMA_VERSION,
    createdAt: AT,
    organizationId: IDS.org,
    data,
  };
}

export function eventCatalog(): {
  schemaVersion: number;
  envelope: Record<string, unknown>;
  events: EventCatalogEntry[];
} {
  return {
    schemaVersion: WEBHOOK_SCHEMA_VERSION,
    envelope: {
      id: 'Stable event id (UUID). Identical across retries and replays; use it for idempotency.',
      type: 'Event type, for example contact.created',
      schemaVersion: `Payload schema version, currently ${WEBHOOK_SCHEMA_VERSION}`,
      createdAt: 'ISO 8601 time the event occurred',
      organizationId: 'Your organization id',
      data: 'Event specific payload',
    },
    events: PUBLIC_WEBHOOK_EVENTS.map((type) => {
      const example = DESCRIPTIONS[type]?.example ?? {};
      return {
        type,
        description: DESCRIPTIONS[type]?.description ?? '',
        schemaVersion: WEBHOOK_SCHEMA_VERSION,
        example,
        envelopeExample: envelopeExample(type, example),
      };
    }),
  };
}
