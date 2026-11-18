import { PendingWait } from './execution-engine.service';
import { waitAcceptsEvent } from './wait-match';

const base: PendingWait = { event: 'message.received', nodeId: 'n', sequence: 3, timeoutAt: '' };

describe('waitAcceptsEvent', () => {
  it('accepts any event for a plain wait', () => {
    expect(waitAcceptsEvent(base, {}, { text: 'hi' })).toBe(true);
  });

  it('requires a listed reply id', () => {
    const pending = { ...base, replyIds: ['cod_confirm', 'cod_cancel'] };
    expect(waitAcceptsEvent(pending, {}, { reply: { id: 'cod_confirm' } })).toBe(true);
    expect(waitAcceptsEvent(pending, {}, { reply: { id: 'other' } })).toBe(false);
    expect(waitAcceptsEvent(pending, {}, { text: 'yes' })).toBe(false);
  });

  it('ignores replies that quote another message', () => {
    const pending = { ...base, replyIds: ['ok'], contextMessageId: 'm1' };
    expect(waitAcceptsEvent(pending, {}, { reply: { id: 'ok' }, contextMessageId: 'm1' })).toBe(
      true,
    );
    expect(waitAcceptsEvent(pending, {}, { reply: { id: 'ok' }, contextMessageId: null })).toBe(
      true,
    );
    expect(waitAcceptsEvent(pending, {}, { reply: { id: 'ok' }, contextMessageId: 'm2' })).toBe(
      false,
    );
  });

  it('only resumes order scoped executions for the same order', () => {
    const pending = { ...base, event: 'order.prepaid_converted' };
    expect(waitAcceptsEvent(pending, { orderId: '1' }, { orderId: '1' })).toBe(true);
    expect(waitAcceptsEvent(pending, { orderId: '1' }, { orderId: '2' })).toBe(false);
    expect(waitAcceptsEvent(pending, { checkoutId: 'c' }, { orderId: '2' })).toBe(true);
  });
});
