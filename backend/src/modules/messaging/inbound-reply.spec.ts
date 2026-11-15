import { extractInboundReply } from './inbound-reply';

describe('extractInboundReply', () => {
  it('reads interactive button replies', () => {
    expect(
      extractInboundReply({
        type: 'button_reply',
        button_reply: { id: 'cod_confirm', title: 'Confirm' },
      }),
    ).toEqual({
      kind: 'button',
      id: 'cod_confirm',
      title: 'Confirm',
    });
  });

  it('reads list replies', () => {
    expect(
      extractInboundReply({ type: 'list_reply', list_reply: { id: 'r5', title: '5 stars' } }),
    ).toEqual({
      kind: 'list',
      id: 'r5',
      title: '5 stars',
    });
  });

  it('reads template quick reply buttons', () => {
    expect(extractInboundReply({ payload: 'STOP_PROMO', text: 'Stop promotions' })).toEqual({
      kind: 'template_button',
      id: 'STOP_PROMO',
      title: 'Stop promotions',
    });
  });

  it('returns null for absent or unknown shapes', () => {
    expect(extractInboundReply(undefined)).toBeNull();
    expect(extractInboundReply({ nfm_reply: {} })).toBeNull();
  });
});
