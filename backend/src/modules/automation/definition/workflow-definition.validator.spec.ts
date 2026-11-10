import { validateWorkflowDefinition } from './workflow-definition.validator';

const CHANNEL = '11111111-1111-4111-8111-111111111111';

export function sampleDefinition() {
  return {
    entryNodeId: 't',
    nodes: [
      { id: 't', type: 'trigger', config: { type: 'contact.created' } },
      {
        id: 'c',
        type: 'condition',
        config: {
          condition: {
            combinator: 'and',
            rules: [{ left: 'contact.attributes.city', operator: 'eq', right: 'Mumbai' }],
          },
        },
      },
      {
        id: 'm',
        type: 'send_message',
        config: { channelId: CHANNEL, type: 'TEXT', text: 'Hi {{contact.firstName}}' },
      },
      { id: 'g', type: 'add_tag', config: { tag: 'outside' } },
      { id: 'e', type: 'end', config: {} },
    ],
    edges: [
      { id: 'e1', from: 't', to: 'c' },
      { id: 'e2', from: 'c', to: 'm', when: 'true' },
      { id: 'e3', from: 'c', to: 'g', when: 'false' },
      { id: 'e4', from: 'm', to: 'e' },
      { id: 'e5', from: 'g', to: 'e' },
    ],
  };
}

const codes = (input: unknown) => validateWorkflowDefinition(input).errors.map((e) => e.code);

describe('workflow definition validator', () => {
  it('accepts a valid definition', () => {
    const result = validateWorkflowDefinition(sampleDefinition());
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });
  it('rejects bad shapes', () => {
    expect(codes(null)).toEqual(['INVALID_SHAPE']);
    expect(codes({ nodes: [], edges: [], entryNodeId: 't' })).toContain('INVALID_SHAPE');
  });
  it('detects duplicate ids and dangling edges', () => {
    const def = sampleDefinition();
    def.nodes.push({ id: 'e', type: 'end', config: {} });
    def.edges.push({ id: 'e6', from: 'g', to: 'missing' });
    expect(codes(def)).toEqual(expect.arrayContaining(['DUPLICATE_NODE_ID', 'DANGLING_EDGE']));
  });
  it('requires the entry to be a trigger', () => {
    const def = sampleDefinition();
    def.entryNodeId = 'c';
    expect(codes(def)).toContain('ENTRY_NOT_TRIGGER');
  });
  it('requires both condition branches and outgoing paths', () => {
    const def = sampleDefinition();
    def.edges = def.edges.filter((e) => e.id !== 'e3' && e.id !== 'e4');
    expect(codes(def)).toEqual(
      expect.arrayContaining(['MISSING_BRANCH', 'NO_OUTGOING_EDGE', 'UNREACHABLE_NODE']),
    );
  });
  it('requires branch cases and default edges', () => {
    const def = sampleDefinition();
    def.nodes[1] = {
      id: 'c',
      type: 'branch',
      config: { expression: 'event.payload.kind', cases: ['a'] },
    } as never;
    def.edges = def.edges.map((e) => (e.id === 'e2' ? { ...e, when: 'a' } : e));
    expect(codes(def)).toContain('MISSING_BRANCH');
  });
  it('flags cycles as warnings', () => {
    const def = sampleDefinition();
    def.edges.push({ id: 'loop', from: 'g', to: 'c' });
    const result = validateWorkflowDefinition(def);
    expect(result.valid).toBe(true);
    expect(result.warnings.map((w) => w.code)).toContain('CYCLE');
  });
  it('caps the node count', () => {
    const def = sampleDefinition();
    for (let i = 0; i < 200; i += 1) def.nodes.push({ id: `x${i}`, type: 'end', config: {} });
    expect(codes(def)).toEqual(['TOO_MANY_NODES']);
  });
  it('validates node configs per type', () => {
    const def = sampleDefinition();
    def.nodes[2] = {
      id: 'm',
      type: 'send_message',
      config: { channelId: 'nope', type: 'TEXT' },
    } as never;
    def.nodes.push({ id: 'w', type: 'wait', config: {} } as never);
    def.edges.push({ id: 'w1', from: 'g', to: 'w' }, { id: 'w2', from: 'w', to: 'e' });
    const messages = validateWorkflowDefinition(def)
      .errors.map((e) => e.message)
      .join('\n');
    expect(messages).toContain('channelId must be a UUID');
    expect(messages).toContain('text is required');
    expect(messages).toContain('wait requires exactly one');
  });
  it('validates scheduled triggers and http nodes', () => {
    const def = sampleDefinition();
    def.nodes[0] = {
      id: 't',
      type: 'trigger',
      config: { type: 'scheduled', cron: 'bad' },
    } as never;
    def.nodes[3] = {
      id: 'g',
      type: 'http_request',
      config: { method: 'FETCH', url: 'ftp://x', saveAs: '1x' },
    } as never;
    const messages = validateWorkflowDefinition(def)
      .errors.map((e) => e.message)
      .join('\n');
    expect(messages).toContain('cron');
    expect(messages).toContain('segmentId');
    expect(messages).toContain('method must be');
    expect(messages).toContain('url must start');
    expect(messages).toContain('saveAs');
  });
});
