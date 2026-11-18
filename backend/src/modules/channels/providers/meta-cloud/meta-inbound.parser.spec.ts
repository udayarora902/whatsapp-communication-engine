import { MessageType } from '@prisma/client';
import nfmReply from './fixtures/webhook-nfm-reply.json';
import referral from './fixtures/webhook-referral.json';
import { parseFlowReply } from './meta-inbound.parser';
import { parseMetaWebhook } from './meta-webhook.parser';

describe('Meta inbound parsing of flows and ad referrals', () => {
  it('parses an nfm_reply with its response_json and context', () => {
    const [message] = parseMetaWebhook(nfmReply).entries[0].messages;
    expect(message).toMatchObject({
      type: MessageType.INTERACTIVE,
      from: '919811111111',
      text: 'Sent',
      contextProviderMessageId: 'wamid.HBgMOTE5ODExMTExMTExFQIAERgSQzVGOUQzQjA4QzE3QjM1RkFBAA==',
    });
    expect(message.flowReply).toEqual({
      name: 'flow',
      body: 'Sent',
      flowToken: 'flow:6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b:Zm9vYmFyYmF6',
      response: {
        flow_token: 'flow:6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b:Zm9vYmFyYmF6',
        full_name: 'Asha Rao',
        email: 'asha@example.com',
        interests: ['shoes', 'bags'],
        address: { city: 'Pune' },
      },
    });
    expect(message.referral).toBeUndefined();
  });

  it('keeps a reply with a malformed response_json', () => {
    expect(
      parseFlowReply({ type: 'nfm_reply', nfm_reply: { response_json: '{oops', body: 'Sent' } }),
    ).toEqual({ name: undefined, body: 'Sent', flowToken: undefined, response: {} });
    expect(parseFlowReply({ type: 'button_reply' })).toBeUndefined();
  });

  it('extracts a Click to WhatsApp referral', () => {
    const [message] = parseMetaWebhook(referral).entries[0].messages;
    expect(message.text).toBe('Hi, is this still available?');
    expect(message.referral).toEqual({
      sourceUrl: 'https://fb.me/3cr4Wqqkv',
      sourceId: '120208870012340567',
      sourceType: 'ad',
      headline: 'Winter sale: 40% off sneakers',
      body: 'Tap to chat with us on WhatsApp',
      mediaType: 'image',
      imageUrl: 'https://scontent.xx.fbcdn.net/v/t45.1600-4/ad-image.jpg',
      thumbnailUrl: 'https://scontent.xx.fbcdn.net/v/t45.1600-4/ad-thumb.jpg',
      ctwaClid:
        'ARAkLkA8rmlFeiCktEJQ-QTwRiyYHAFDLMNDBH0CD3qpjd0HR4irJ6LEkR7JwFF4XvnO2E4Nx0-eM-GABDLOPaOdRMv-_zfUQ2a',
    });
  });
});
