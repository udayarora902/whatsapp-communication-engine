import connectionUpdate from './fixtures/webhook-connection-update.json';
import upsertImage from './fixtures/webhook-messages-upsert-image.json';
import upsertText from './fixtures/webhook-messages-upsert.json';
import messagesUpdate from './fixtures/webhook-messages-update.json';
import {
  normalizeEvolutionEvent,
  parseEvolutionWebhook,
  phoneFromJid,
} from './evolution-webhook.parser';
import { verifyApiKey } from './evolution.provider';

describe('Evolution webhook parsing', () => {
  it('normalizes a text MESSAGES_UPSERT', () => {
    const [entry] = parseEvolutionWebhook(upsertText).entries;
    expect(entry.messages).toHaveLength(1);
    expect(entry.messages[0]).toMatchObject({
      providerMessageId: '3EB0B430B6F8F1D0E053AC120E0A9E5C',
      from: '919855555555',
      profileName: 'Asha',
      type: 'TEXT',
      text: 'Where is my order?',
      timestamp: new Date(1764670100 * 1000),
    });
  });

  it('normalizes an image with caption and media reference', () => {
    const [entry] = parseEvolutionWebhook(upsertImage).entries;
    expect(entry.messages[0]).toMatchObject({
      type: 'IMAGE',
      text: 'Damaged box',
      media: {
        providerMediaId: '3EB0C767D26A1D8C',
        mimeType: 'image/jpeg',
        caption: 'Damaged box',
      },
    });
  });

  it('ignores echoes of our own messages and group chats', () => {
    const own = {
      ...upsertText,
      data: { ...upsertText.data, key: { ...upsertText.data.key, fromMe: true } },
    };
    const group = {
      ...upsertText,
      data: { ...upsertText.data, key: { ...upsertText.data.key, remoteJid: '1203630@g.us' } },
    };
    expect(parseEvolutionWebhook(own).entries[0].messages).toHaveLength(0);
    expect(parseEvolutionWebhook(group).entries[0].messages).toHaveLength(0);
  });

  it('maps MESSAGES_UPDATE acks to message statuses', () => {
    const [entry] = parseEvolutionWebhook(messagesUpdate).entries;
    expect(entry.statuses).toEqual([
      expect.objectContaining({
        providerMessageId: 'BAE594145F4C59B4',
        status: 'READ',
        recipient: '919811111111',
      }),
    ]);
    const delivered = {
      ...messagesUpdate,
      data: { ...messagesUpdate.data, status: 'DELIVERY_ACK' },
    };
    expect(parseEvolutionWebhook(delivered).entries[0].statuses[0].status).toBe('DELIVERED');
  });

  it('turns CONNECTION_UPDATE into a connection account update', () => {
    const [entry] = parseEvolutionWebhook(connectionUpdate).entries;
    expect(entry.accountUpdates).toEqual([
      { kind: 'connection', status: 'open', raw: { state: 'open', reason: 200 } },
    ]);
  });

  it('accepts both event spellings and ignores unknown events', () => {
    expect(normalizeEvolutionEvent('messages.upsert')).toBe('MESSAGES_UPSERT');
    expect(normalizeEvolutionEvent('MESSAGES_UPSERT')).toBe('MESSAGES_UPSERT');
    const parsed = parseEvolutionWebhook({ event: 'presence.update', data: {} });
    expect(parsed.entries[0]).toMatchObject({ messages: [], statuses: [], accountUpdates: [] });
  });

  it('extracts phone numbers only from one to one jids', () => {
    expect(phoneFromJid('919855555555@s.whatsapp.net')).toBe('919855555555');
    expect(phoneFromJid('919855555555:12@s.whatsapp.net')).toBe('919855555555');
    expect(phoneFromJid('1203630@g.us')).toBeUndefined();
    expect(phoneFromJid(undefined)).toBeUndefined();
  });

  it('compares api keys in constant time and rejects missing values', () => {
    expect(verifyApiKey('hook-secret', 'hook-secret')).toBe(true);
    expect(verifyApiKey('hook-secret', 'hook-secreT')).toBe(false);
    expect(verifyApiKey('hook-secret', 'short')).toBe(false);
    expect(verifyApiKey(undefined, 'x')).toBe(false);
    expect(verifyApiKey('x', undefined)).toBe(false);
  });
});
