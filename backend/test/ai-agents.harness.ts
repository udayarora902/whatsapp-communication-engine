import { TestingModuleBuilder } from '@nestjs/testing';
import { ConversationsService } from '../src/modules/inbox/conversations.service';
import { SendMessageInput } from '../src/modules/messaging/messaging.contracts';
import { MessagingService } from '../src/modules/messaging/messaging.service';
import { PrismaService } from '../src/infra/prisma/prisma.service';

// Fakes for the AI agents e2e spec: outbound sends and human handovers are captured instead of
// reaching the messaging and inbox domains.
export const sent: SendMessageInput[] = [];
export const handovers: Array<{ conversationId: string; reason: string }> = [];

const fakeMessaging = {
  enqueue: jest.fn(async (input: SendMessageInput) => {
    sent.push(input);
    return { id: `fake-${sent.length}`, ...input };
  }),
};

const fakeConversations = {
  assign: jest.fn(async () => ({})),
  requestHumanHandover: jest.fn(async (_org: string, conversationId: string, reason: string) => {
    handovers.push({ conversationId, reason });
    return { id: conversationId };
  }),
};

export function withFakes(builder: TestingModuleBuilder): TestingModuleBuilder {
  return builder
    .overrideProvider(MessagingService)
    .useValue(fakeMessaging)
    .overrideProvider(ConversationsService)
    .useValue(fakeConversations);
}

// Creates a contact, an AI handled conversation and one inbound text message.
export async function createInboundRows(
  prisma: PrismaService,
  input: { organizationId: string; channelId: string; agentId: string; body: string },
) {
  const { organizationId, channelId, agentId, body } = input;
  const contact = await prisma.contact.create({
    data: {
      organizationId,
      phoneE164: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`,
      firstName: 'Priya',
    },
  });
  const conversation = await prisma.conversation.create({
    data: {
      organizationId,
      channelId,
      contactId: contact.id,
      aiHandling: true,
      aiAgentId: agentId,
    },
  });
  const message = await prisma.message.create({
    data: {
      organizationId,
      channelId,
      conversationId: conversation.id,
      contactId: contact.id,
      provider: 'MOCK',
      direction: 'INBOUND',
      type: 'TEXT',
      status: 'RECEIVED',
      body,
    },
  });
  return { conversationId: conversation.id, contactId: contact.id, messageId: message.id };
}

// Adds another inbound text message to an existing conversation.
export async function addInboundMessage(
  prisma: PrismaService,
  input: {
    organizationId: string;
    channelId: string;
    conversationId: string;
    contactId: string;
    body: string;
  },
) {
  return prisma.message.create({
    data: {
      organizationId: input.organizationId,
      channelId: input.channelId,
      conversationId: input.conversationId,
      contactId: input.contactId,
      provider: 'MOCK',
      direction: 'INBOUND',
      type: 'TEXT',
      status: 'RECEIVED',
      body: input.body,
    },
  });
}
