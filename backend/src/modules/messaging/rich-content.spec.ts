import { MessageType } from '@prisma/client';
import { assertContentForType, capabilityFor } from './outbound-content';
import { isRichType, RICH_TYPES, richBody, richContentFromInput } from './rich-content';
import { extractInboundReply, isCsatReply } from './inbound-reply';

const base = { organizationId: 'o', channelId: 'c' };

describe('rich content mapping', () => {
  it('maps API types to stored types and capabilities', () => {
    expect(RICH_TYPES.BUTTONS.stored).toBe(MessageType.INTERACTIVE);
    expect(RICH_TYPES.REACTION.stored).toBe(MessageType.REACTION);
    expect(RICH_TYPES.CONTACTS.stored).toBe(MessageType.CONTACTS);
    expect(capabilityFor('PRODUCT_LIST')).toBe('commerce');
    expect(capabilityFor('FLOW')).toBe('flows');
    expect(capabilityFor('STICKER')).toBe('media');
    expect(isRichType('TEXT')).toBe(false);
  });

  it('builds content from the matching field and defaults flow options', () => {
    expect(
      richContentFromInput({
        ...base,
        type: 'FLOW',
        flow: { flowId: 'row', flowCta: 'Go', body: 'Hi' },
      }),
    ).toEqual({
      kind: 'flow',
      flowId: 'row',
      flowCta: 'Go',
      body: 'Hi',
      flowToken: '',
      flowAction: 'navigate',
    });
    expect(richContentFromInput({ ...base, type: 'LIST' })).toBeNull();
    expect(() => assertContentForType({ ...base, type: 'LIST' })).toThrow(/missing its content/);
  });

  it('rejects captioned stickers', () => {
    expect(() =>
      assertContentForType({
        ...base,
        type: 'STICKER',
        media: { url: 'https://x/y.webp', caption: 'hi' },
      }),
    ).toThrow(/caption/);
  });

  it('derives a preview body', () => {
    expect(richBody({ kind: 'reaction', messageId: 'm', emoji: 'x' })).toBe('x');
    expect(
      richBody({
        kind: 'contacts',
        contacts: [{ name: { formattedName: 'A' } }, { name: { formattedName: 'B' } }],
      }),
    ).toBe('A, B');
    expect(richBody({ kind: 'catalog', body: 'Shop' })).toBe('Shop');
  });

  it('recognizes csat survey replies', () => {
    expect(
      isCsatReply(extractInboundReply({ button_reply: { id: 'csat:c1:5', title: '5' } })),
    ).toBe(true);
    expect(isCsatReply(extractInboundReply({ list_reply: { id: 'other', title: 'x' } }))).toBe(
      false,
    );
    expect(isCsatReply(null)).toBe(false);
  });
});
