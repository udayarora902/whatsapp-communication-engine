import flowPreview from '../src/modules/channels/providers/meta-cloud/fixtures/flow-preview.response.json';

// Graph fake for the WhatsApp Flows suite. It keeps the remote flow status so publish and
// deprecate behave like Meta, and numbers sent messages so replies can quote them.
export const WABA = '102290129340398';
export const PHONE = '106540352242922';
export const META_FLOW = '1243586047183652';

export const remote = {
  status: 'DRAFT',
  validationErrors: [] as unknown[],
  sent: 0,
};

export interface GraphCall {
  path: string;
  options: { method?: string; body?: unknown; query?: Record<string, string>; headers?: unknown };
}

export const graphCalls: GraphCall[] = [];

export const fakeGraph = {
  version: 'v21.0',
  call: async (path: string, _token: string | null, options: GraphCall['options'] = {}) => {
    graphCalls.push({ path, options });
    const method = options.method ?? 'GET';
    if (path === PHONE) {
      return { id: PHONE, display_phone_number: '+91 98111 11111', quality_rating: 'GREEN' };
    }
    if (path === `${WABA}/flows`) return { id: META_FLOW };
    if (path === `${META_FLOW}/assets`) return { success: true, validation_errors: [] };
    if (path === `${META_FLOW}/publish`) {
      remote.status = 'PUBLISHED';
      return { success: true };
    }
    if (path === `${META_FLOW}/deprecate`) {
      remote.status = 'DEPRECATED';
      return { success: true };
    }
    if (path === META_FLOW && method !== 'GET') return { success: true };
    if (path === META_FLOW && options.query?.fields?.startsWith('preview')) return flowPreview;
    if (path === META_FLOW) {
      return {
        id: META_FLOW,
        status: remote.status,
        categories: ['LEAD_GENERATION'],
        validation_errors: remote.validationErrors,
        json_version: '6.0',
      };
    }
    if (path === `${PHONE}/messages`) {
      remote.sent += 1;
      return { messages: [{ id: `wamid.flow.${remote.sent}` }] };
    }
    return {};
  },
};

export const leadFlow = {
  version: '6.0',
  screens: [
    {
      id: 'WELCOME',
      title: 'Tell us about you',
      terminal: true,
      layout: {
        type: 'SingleColumnLayout',
        children: [
          {
            type: 'Form',
            name: 'lead',
            children: [
              { type: 'TextInput', name: 'full_name', label: 'Name' },
              { type: 'TextInput', name: 'email', label: 'Email', 'input-type': 'email' },
              { type: 'Footer', label: 'Submit', 'on-click-action': { name: 'complete' } },
            ],
          },
        ],
      },
    },
  ],
  whatsapp_communication_engine: { attributeMapping: { full_name: 'lead_name', email: 'lead_email' } },
};

// Meta webhook body for a customer message on the flows channel.
export function metaInbound(message: Record<string, unknown>, from = '919811122222') {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550783881', phone_number_id: PHONE },
              contacts: [{ profile: { name: 'Asha Rao' }, wa_id: from }],
              messages: [{ from, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
            },
          },
        ],
      },
    ],
  };
}

export function nfmReply(id: string, response: Record<string, unknown>, contextId?: string) {
  return metaInbound({
    id,
    type: 'interactive',
    ...(contextId ? { context: { from: '15550783881', id: contextId } } : {}),
    interactive: {
      type: 'nfm_reply',
      nfm_reply: { response_json: JSON.stringify(response), body: 'Sent', name: 'flow' },
    },
  });
}
