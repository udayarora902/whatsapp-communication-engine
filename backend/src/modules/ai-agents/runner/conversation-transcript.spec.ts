import {
  TranscriptSourceMessage,
  buildTranscript,
  countAssistantTurns,
  latestInboundText,
} from './conversation-transcript';

function msg(
  direction: 'INBOUND' | 'OUTBOUND',
  body: string | null,
  at: number,
  type = 'TEXT',
): TranscriptSourceMessage {
  return {
    direction,
    body,
    createdAt: new Date(at),
    type: type as TranscriptSourceMessage['type'],
  };
}

describe('buildTranscript', () => {
  it('maps directions to roles and collapses consecutive same role messages', () => {
    const transcript = buildTranscript([
      msg('INBOUND', 'Hi', 1),
      msg('INBOUND', 'I need help', 2),
      msg('OUTBOUND', 'Sure', 3),
      msg('OUTBOUND', 'What is the issue?', 4),
      msg('INBOUND', 'Order late', 5),
    ]);
    expect(transcript).toEqual([
      { role: 'user', content: 'Hi\nI need help' },
      { role: 'assistant', content: 'Sure\nWhat is the issue?' },
      { role: 'user', content: 'Order late' },
    ]);
  });

  it('sorts by time, drops leading assistant turns and system messages', () => {
    const transcript = buildTranscript([
      msg('INBOUND', 'second', 20),
      msg('OUTBOUND', 'welcome', 10),
      msg('OUTBOUND', 'assigned', 15, 'SYSTEM'),
    ]);
    expect(transcript).toEqual([{ role: 'user', content: 'second' }]);
  });

  it('describes non text messages by type', () => {
    const transcript = buildTranscript([msg('INBOUND', null, 1, 'IMAGE')]);
    expect(transcript[0].content).toBe('[image message]');
  });

  it('counts assistant turns and finds the latest inbound text', () => {
    const messages = [
      msg('INBOUND', 'a', 1),
      msg('OUTBOUND', 'b', 2),
      msg('OUTBOUND', 'c', 3),
      msg('INBOUND', 'latest', 4),
    ];
    expect(countAssistantTurns(messages)).toBe(2);
    expect(latestInboundText(messages)).toBe('latest');
    expect(latestInboundText([])).toBe('');
  });
});
