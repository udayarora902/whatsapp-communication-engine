import { TestingModuleBuilder } from '@nestjs/testing';
import { AiAgentRunnerService } from '../../ai-agents/ai-agent-runner.service';
import { ContactsService } from '../../contacts/contacts.service';
import { TagsService } from '../../contacts/tags.service';
import { ConversationsService } from '../../inbox/conversations.service';
import { MessagingService } from '../../messaging/messaging.service';
import { SegmentsService } from '../../segments/segments.service';

// Test support for the automation e2e suite: recording fakes for the services the engine calls
// and a reference workflow definition. Not imported by production code.
export const calls = {
  messages: [] as unknown[],
  tagsAdded: [] as unknown[],
  assigned: [] as unknown[],
  ai: [] as unknown[],
};
export const fakes = {
  messaging: {
    enqueue: async (input: Record<string, unknown>) => (
      calls.messages.push(input),
      { id: `msg-${calls.messages.length}` }
    ),
  },
  tags: {
    addTagByName: async (...args: unknown[]) => void calls.tagsAdded.push(args),
    removeTagByName: async () => undefined,
  },
  contacts: {
    getById: async (_org: string, id: string) => ({ id }),
    findOrCreateByPhone: async () => {
      throw new Error('not used');
    },
    isSuppressed: async () => false,
    buildTemplateContext: () => ({}),
  },
  segments: { isMember: async () => true, resolveContactIds: async function* () {} },
  conversations: {
    assign: async (...args: unknown[]) => void calls.assigned.push(args),
    requestHumanHandover: async () => undefined,
  },
  ai: { enqueueInboundHandling: async (input: unknown) => void calls.ai.push(input) },
};

export function overrideAutomationDependencies(b: TestingModuleBuilder): TestingModuleBuilder {
  return b
    .overrideProvider(MessagingService)
    .useValue(fakes.messaging)
    .overrideProvider(TagsService)
    .useValue(fakes.tags)
    .overrideProvider(ContactsService)
    .useValue(fakes.contacts)
    .overrideProvider(SegmentsService)
    .useValue(fakes.segments)
    .overrideProvider(ConversationsService)
    .useValue(fakes.conversations)
    .overrideProvider(AiAgentRunnerService)
    .useValue(fakes.ai);
}

export function referenceDefinition(
  channelId: string,
  serverUrl: string,
  trigger: Record<string, unknown> = { type: 'contact.created' },
) {
  return {
    entryNodeId: 't',
    nodes: [
      { id: 't', type: 'trigger', config: trigger },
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
        config: { channelId, type: 'TEXT', text: 'Hi {{contact.firstName}}' },
      },
      { id: 'g', type: 'add_tag', config: { tag: 'non-mumbai' } },
      { id: 'w', type: 'wait', config: { durationSeconds: 1 } },
      {
        id: 'h',
        type: 'http_request',
        config: {
          method: 'POST',
          url: serverUrl,
          body: { id: '{{contact.id}}' },
          saveAs: 'crm',
          allowPrivateTargets: true,
        },
      },
      { id: 'e', type: 'end', config: {} },
    ],
    edges: [
      { id: 'e1', from: 't', to: 'c' },
      { id: 'e2', from: 'c', to: 'm', when: 'true' },
      { id: 'e3', from: 'c', to: 'g', when: 'false' },
      { id: 'e4', from: 'm', to: 'w' },
      { id: 'e5', from: 'g', to: 'w' },
      { id: 'e6', from: 'w', to: 'h' },
      { id: 'e7', from: 'h', to: 'e' },
    ],
  };
}
