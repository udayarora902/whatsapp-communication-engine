export const QUEUES = {
  MESSAGE_SEND: 'message-send',
  WEBHOOK_INBOUND: 'webhook-inbound',
  CAMPAIGN_ORCHESTRATION: 'campaign-orchestration',
  CAMPAIGN_BATCH: 'campaign-batch',
  AUTOMATION: 'automation',
  AI: 'ai',
  KNOWLEDGE_INDEX: 'knowledge-index',
  INTEGRATION: 'integration',
  WEBHOOK_OUTBOUND: 'webhook-outbound',
  CONTACT_IMPORT: 'contact-import',
  NOTIFICATIONS: 'notifications',
  MAINTENANCE: 'maintenance',
  PRIVACY: 'privacy',
  MEDIA_DOWNLOAD: 'media-download',
  LINK_CLICK: 'link-click',
  CATALOG_SYNC: 'catalog-sync',
  INBOX_AUTOMATION: 'inbox-automation',
  CAMPAIGN_AB: 'campaign-ab',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUES: QueueName[] = Object.values(QUEUES);
