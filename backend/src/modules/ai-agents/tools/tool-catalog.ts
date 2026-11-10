import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { JsonSchemaLite } from '../llm/llm-provider.interface';

export const TOOL_KEYS = [
  'search_knowledge',
  'get_contact',
  'update_contact_attribute',
  'add_tag',
  'fetch_order',
  'check_inventory',
  'create_ticket',
  'fetch_shipping_status',
  'escalate_to_human',
  'http_request',
] as const;

export type ToolKey = (typeof TOOL_KEYS)[number];

export interface ToolCatalogEntry {
  key: ToolKey;
  description: string;
  inputSchema: JsonSchemaLite;
  requiredPermissions: string[];
  // Tools that read or change the conversation and its contact cannot run in the playground.
  requiresConversation: boolean;
  // Documented config keys so the API can validate tenant supplied configuration.
  configKeys: string[];
  usesHttp: boolean;
}

const HTTP_CONFIG_KEYS = [
  'urlTemplate',
  'method',
  'headers',
  'secrets',
  'secretCiphertext',
  'allowPrivateTargets',
];

export const TOOL_CATALOG: Record<ToolKey, ToolCatalogEntry> = {
  search_knowledge: {
    key: 'search_knowledge',
    description:
      'Search the knowledge base for passages relevant to a question. Returns passages with their source names.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The question or keywords to search for' },
        topK: { type: 'integer', description: 'Number of passages to return, 1 to 10' },
      },
      required: ['query'],
    },
    requiredPermissions: [],
    requiresConversation: false,
    configKeys: [],
    usesHttp: false,
  },
  get_contact: {
    key: 'get_contact',
    description:
      'Read the profile of the customer in this conversation: name, email, location, tags and order summary.',
    inputSchema: { type: 'object', properties: {} },
    requiredPermissions: [PERMISSIONS.CONTACTS_READ],
    requiresConversation: true,
    configKeys: [],
    usesHttp: false,
  },
  update_contact_attribute: {
    key: 'update_contact_attribute',
    description:
      'Set a custom attribute on the customer profile. Only allowlisted attribute keys can be written.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Attribute key' },
        value: { type: 'string', description: 'Attribute value as text' },
      },
      required: ['key', 'value'],
    },
    requiredPermissions: [PERMISSIONS.CONTACTS_WRITE],
    requiresConversation: true,
    configKeys: ['allowedKeys'],
    usesHttp: false,
  },
  add_tag: {
    key: 'add_tag',
    description: 'Add a tag to the customer profile, creating the tag if it does not exist.',
    inputSchema: {
      type: 'object',
      properties: { tag: { type: 'string', description: 'Tag name' } },
      required: ['tag'],
    },
    requiredPermissions: [PERMISSIONS.CONTACTS_WRITE],
    requiresConversation: true,
    configKeys: ['allowedTags'],
    usesHttp: false,
  },
  fetch_order: {
    key: 'fetch_order',
    description: 'Look up an order by its id in the store system and return its status and items.',
    inputSchema: {
      type: 'object',
      properties: { orderId: { type: 'string', description: 'The order id or number' } },
      required: ['orderId'],
    },
    requiredPermissions: [PERMISSIONS.INTEGRATIONS_READ],
    requiresConversation: false,
    configKeys: HTTP_CONFIG_KEYS,
    usesHttp: true,
  },
  check_inventory: {
    key: 'check_inventory',
    description: 'Check stock availability of a product by SKU.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'Product SKU' },
        quantity: { type: 'integer', description: 'Desired quantity' },
      },
      required: ['sku'],
    },
    requiredPermissions: [PERMISSIONS.INTEGRATIONS_READ],
    requiresConversation: false,
    configKeys: HTTP_CONFIG_KEYS,
    usesHttp: true,
  },
  create_ticket: {
    key: 'create_ticket',
    description: 'Create a support ticket for the team to follow up on this conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string', description: 'Short subject' },
        description: { type: 'string', description: 'What the customer needs' },
        priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'] },
      },
      required: ['subject', 'description'],
    },
    requiredPermissions: [PERMISSIONS.INBOX_WRITE],
    requiresConversation: true,
    configKeys: ['userId', 'teamId', 'labelName'],
    usesHttp: false,
  },
  fetch_shipping_status: {
    key: 'fetch_shipping_status',
    description: 'Fetch the shipping and tracking status for an order or tracking number.',
    inputSchema: {
      type: 'object',
      properties: {
        orderId: { type: 'string', description: 'Order id' },
        trackingNumber: { type: 'string', description: 'Carrier tracking number' },
      },
    },
    requiredPermissions: [PERMISSIONS.INTEGRATIONS_READ],
    requiresConversation: false,
    configKeys: HTTP_CONFIG_KEYS,
    usesHttp: true,
  },
  escalate_to_human: {
    key: 'escalate_to_human',
    description:
      'Hand the conversation over to a human agent. Use when the customer asks for a person or you cannot help.',
    inputSchema: {
      type: 'object',
      properties: { reason: { type: 'string', description: 'Why the handover is needed' } },
      required: ['reason'],
    },
    requiredPermissions: [PERMISSIONS.INBOX_WRITE],
    requiresConversation: true,
    configKeys: ['teamId'],
    usesHttp: false,
  },
  http_request: {
    key: 'http_request',
    description:
      'Call an approved external API endpoint. Only paths under the configured base urls are allowed.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path or full url under an allowed base url' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        body: { type: 'string', description: 'JSON body for write methods' },
      },
      required: ['path'],
    },
    requiredPermissions: [PERMISSIONS.INTEGRATIONS_READ],
    requiresConversation: false,
    configKeys: [
      'allowedBaseUrls',
      'headers',
      'secrets',
      'secretCiphertext',
      'allowPrivateTargets',
    ],
    usesHttp: true,
  },
};

export function getCatalogEntry(key: string): ToolCatalogEntry | undefined {
  return (TOOL_CATALOG as Record<string, ToolCatalogEntry | undefined>)[key];
}

export function isToolKey(key: string): key is ToolKey {
  return (TOOL_KEYS as readonly string[]).includes(key);
}

// A tool call may run only when every permission the catalog requires was granted on the tool
// row by an administrator.
export function hasRequiredPermissions(entry: ToolCatalogEntry, granted: string[]): boolean {
  return entry.requiredPermissions.every((p) => granted.includes(p));
}

export function missingPermissions(entry: ToolCatalogEntry, granted: string[]): string[] {
  return entry.requiredPermissions.filter((p) => !granted.includes(p));
}
