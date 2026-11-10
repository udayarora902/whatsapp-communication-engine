import { MessageStatus, MessageType, TemplateStatus } from '@prisma/client';
import { parseMetaWebhook } from './meta-webhook.parser';

function envelope(field: string, value: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: '1234567890', changes: [{ field, value }] }],
  };
}

const metadata = { display_phone_number: '15550001111', phone_number_id: '111222333' };

describe('parseMetaWebhook', () => {
  it('parses text, media, location and interactive messages with profile names', () => {
    const parsed = parseMetaWebhook(
      envelope('messages', {
        messaging_product: 'whatsapp',
        metadata,
        contacts: [{ profile: { name: 'Priya' }, wa_id: '919999999999' }],
        messages: [
          {
            from: '919999999999',
            id: 'wamid.text',
            timestamp: '1700000000',
            type: 'text',
            text: { body: 'hello' },
          },
          {
            from: '919999999999',
            id: 'wamid.img',
            timestamp: '1700000001',
            type: 'image',
            image: { id: 'media-1', mime_type: 'image/jpeg', sha256: 'abc', caption: 'look' },
            context: { from: '15550001111', id: 'wamid.parent' },
          },
          {
            from: '919999999999',
            id: 'wamid.loc',
            timestamp: '1700000002',
            type: 'location',
            location: { latitude: 12.9, longitude: 77.5, name: 'Office', address: 'MG Road' },
          },
          {
            from: '919999999999',
            id: 'wamid.btn',
            timestamp: '1700000003',
            type: 'interactive',
            interactive: { type: 'button_reply', button_reply: { id: 'yes', title: 'Yes please' } },
          },
          {
            from: '919999999999',
            id: 'wamid.unk',
            timestamp: '1700000004',
            type: 'order',
            order: {},
          },
        ],
      }),
    );
    expect(parsed.entries).toHaveLength(1);
    const entry = parsed.entries[0];
    expect(entry.wabaId).toBe('1234567890');
    expect(entry.phoneNumberId).toBe('111222333');
    expect(entry.messages).toHaveLength(5);

    const [text, image, location, button, unknown] = entry.messages;
    expect(text).toMatchObject({
      providerMessageId: 'wamid.text',
      from: '919999999999',
      profileName: 'Priya',
      type: MessageType.TEXT,
      text: 'hello',
    });
    expect(text.timestamp).toEqual(new Date(1700000000 * 1000));
    expect(image).toMatchObject({
      type: MessageType.IMAGE,
      text: 'look',
      contextProviderMessageId: 'wamid.parent',
      media: { providerMediaId: 'media-1', mimeType: 'image/jpeg', sha256: 'abc', caption: 'look' },
    });
    expect(location).toMatchObject({
      type: MessageType.LOCATION,
      text: 'Office',
      location: { latitude: 12.9, longitude: 77.5, name: 'Office', address: 'MG Road' },
    });
    expect(button).toMatchObject({ type: MessageType.INTERACTIVE, text: 'Yes please' });
    expect(button.interactive).toEqual({
      type: 'button_reply',
      button_reply: { id: 'yes', title: 'Yes please' },
    });
    expect(unknown.type).toBe(MessageType.UNKNOWN);
  });

  it('parses status updates including failures with error details', () => {
    const parsed = parseMetaWebhook(
      envelope('messages', {
        messaging_product: 'whatsapp',
        metadata,
        statuses: [
          { id: 'wamid.a', status: 'sent', timestamp: '1700000000', recipient_id: '919999999999' },
          {
            id: 'wamid.a',
            status: 'delivered',
            timestamp: '1700000005',
            recipient_id: '919999999999',
          },
          { id: 'wamid.a', status: 'read', timestamp: '1700000009', recipient_id: '919999999999' },
          {
            id: 'wamid.b',
            status: 'failed',
            timestamp: '1700000010',
            recipient_id: '919999999999',
            errors: [
              {
                code: 131047,
                title: 'Re-engagement message',
                message: 'Re-engagement message',
                error_data: {
                  details: 'More than 24 hours have passed since the customer last replied',
                },
              },
            ],
          },
          { id: 'wamid.c', status: 'weird', timestamp: '1700000011' },
        ],
      }),
    );
    const { statuses, messages } = parsed.entries[0];
    expect(messages).toEqual([]);
    expect(statuses.map((s) => s.status)).toEqual([
      MessageStatus.SENT,
      MessageStatus.DELIVERED,
      MessageStatus.READ,
      MessageStatus.FAILED,
    ]);
    expect(statuses[3]).toMatchObject({
      providerMessageId: 'wamid.b',
      recipient: '919999999999',
      errorCode: '131047',
      errorMessage: 'More than 24 hours have passed since the customer last replied',
    });
  });

  it('parses template status updates', () => {
    const parsed = parseMetaWebhook(
      envelope('message_template_status_update', {
        event: 'REJECTED',
        message_template_id: 987,
        message_template_name: 'order_update',
        message_template_language: 'en_US',
        reason: 'INVALID_FORMAT',
      }),
    );
    expect(parsed.entries[0].templateUpdates).toEqual([
      expect.objectContaining({
        externalId: '987',
        name: 'order_update',
        language: 'en_US',
        status: TemplateStatus.REJECTED,
        reason: 'INVALID_FORMAT',
      }),
    ]);
    const approved = parseMetaWebhook(
      envelope('message_template_status_update', {
        event: 'APPROVED',
        message_template_id: 1,
        reason: 'NONE',
      }),
    );
    expect(approved.entries[0].templateUpdates[0]).toMatchObject({
      status: TemplateStatus.APPROVED,
      reason: undefined,
    });
  });

  it('parses account and phone quality updates', () => {
    const quality = parseMetaWebhook(
      envelope('phone_number_quality_update', {
        display_phone_number: '15550001111',
        event: 'FLAGGED',
        current_limit: 'TIER_1K',
      }),
    );
    expect(quality.entries[0].accountUpdates[0]).toMatchObject({
      kind: 'phone_quality',
      displayPhoneNumber: '15550001111',
      qualityRating: 'FLAGGED',
      messagingTier: 'TIER_1K',
    });
    const review = parseMetaWebhook(envelope('account_review_update', { decision: 'APPROVED' }));
    expect(review.entries[0].accountUpdates[0]).toMatchObject({
      kind: 'account_review',
      status: 'APPROVED',
    });
    const account = parseMetaWebhook(
      envelope('account_update', { phone_number: '15550001111', event: 'ACCOUNT_RESTRICTION' }),
    );
    expect(account.entries[0].accountUpdates[0]).toMatchObject({
      kind: 'account_update',
      status: 'ACCOUNT_RESTRICTION',
    });
  });

  it('tolerates malformed bodies', () => {
    expect(parseMetaWebhook(null).entries).toEqual([]);
    expect(parseMetaWebhook({ entry: 'nope' }).entries).toEqual([]);
    expect(
      parseMetaWebhook({ entry: [{ changes: [{ field: 'messages', value: { messages: [{}] } }] }] })
        .entries[0].messages,
    ).toEqual([]);
  });
});
