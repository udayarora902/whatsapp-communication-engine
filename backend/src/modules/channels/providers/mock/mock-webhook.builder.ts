import { randomUUID } from 'node:crypto';

export interface MockInboundInput {
  phoneNumberId: string;
  from: string;
  text?: string;
  profileName?: string;
  providerMessageId?: string;
  type?: 'text' | 'image' | 'location' | 'interactive';
  mediaId?: string;
  mimeType?: string;
  timestamp?: Date;
  // Raw Meta interactive object, for example a button_reply or an nfm_reply.
  interactive?: Record<string, unknown>;
  // Raw Meta referral object as sent for Click to WhatsApp ads.
  referral?: Record<string, unknown>;
  contextProviderMessageId?: string;
}

export interface MockStatusInput {
  phoneNumberId: string;
  providerMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  recipient?: string;
  errorCode?: number;
  errorMessage?: string;
  timestamp?: Date;
}

// Builds Meta shaped webhook bodies so the mock provider exercises the real Meta parser.
export function buildMockInboundPayload(input: MockInboundInput): Record<string, unknown> {
  const timestamp = String(Math.floor((input.timestamp ?? new Date()).getTime() / 1000));
  const id = input.providerMessageId ?? `wamid.mock.in.${randomUUID()}`;
  const type = input.type ?? 'text';
  const message: Record<string, unknown> = { from: input.from, id, timestamp, type };
  if (type === 'text') {
    message.text = { body: input.text ?? '' };
  } else if (type === 'image') {
    message.image = {
      id: input.mediaId ?? `mock-media-${randomUUID()}`,
      mime_type: input.mimeType ?? 'image/jpeg',
      caption: input.text,
    };
  } else if (type === 'location') {
    message.location = { latitude: 12.97, longitude: 77.59, name: input.text ?? 'Mock place' };
  } else if (type === 'interactive') {
    message.interactive = input.interactive ?? {};
  }
  if (input.referral) {
    message.referral = input.referral;
  }
  if (input.contextProviderMessageId) {
    message.context = { from: '10000000000', id: input.contextProviderMessageId };
  }
  return wrap(input.phoneNumberId, {
    contacts: [{ profile: { name: input.profileName ?? 'Mock Customer' }, wa_id: input.from }],
    messages: [message],
  });
}

export function buildMockStatusPayload(input: MockStatusInput): Record<string, unknown> {
  const status: Record<string, unknown> = {
    id: input.providerMessageId,
    status: input.status,
    timestamp: String(Math.floor((input.timestamp ?? new Date()).getTime() / 1000)),
    recipient_id: input.recipient ?? '10000000000',
  };
  if (input.status === 'failed') {
    status.errors = [
      {
        code: input.errorCode ?? 131026,
        title: 'Mock failure',
        message: input.errorMessage ?? 'Message undeliverable',
        error_data: { details: input.errorMessage ?? 'Message undeliverable' },
      },
    ];
  }
  return wrap(input.phoneNumberId, { statuses: [status] });
}

function wrap(phoneNumberId: string, value: Record<string, unknown>): Record<string, unknown> {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: `mock-waba-${phoneNumberId}`,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '10000000000', phone_number_id: phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  };
}
