import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Contact, Message } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { DomainError } from '../src/common/errors/domain.errors';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { RedisService } from '../src/infra/redis/redis.service';
import { CampaignsWorkerModule } from '../src/modules/campaigns/campaigns-worker.module';
import { orchestrationJobId } from '../src/modules/campaigns/campaigns.contracts';
import { CampaignBatchProcessor } from '../src/modules/campaigns/processors/campaign-batch.processor';
import { CampaignOrchestrationProcessor } from '../src/modules/campaigns/processors/campaign-orchestration.processor';
import { ContactsService } from '../src/modules/contacts/contacts.service';
import { SendMessageInput } from '../src/modules/messaging/messaging.contracts';
import { MessagingService } from '../src/modules/messaging/messaging.service';
import { SegmentsService } from '../src/modules/segments/segments.service';
import { TestApp, TestTenant } from './utils/test-app';

export const fakeMessaging = {
  calls: [] as SendMessageInput[],
  failPhones: new Set<string>(),
  async enqueue(input: SendMessageInput): Promise<Message> {
    if (input.phoneE164 && this.failPhones.has(input.phoneE164)) {
      throw new DomainError('CONSENT_REQUIRED', 'Contact has not opted in');
    }
    this.calls.push(input);
    return { id: randomUUID(), status: 'QUEUED', organizationId: input.organizationId } as Message;
  },
};

// Yields the audience contact ids in chunks of two so a handful of contacts produces several batches.
const fakeSegments = {
  async *resolveContactIds(
    _org: string,
    source: { contactIds?: string[] },
  ): AsyncIterable<string[]> {
    const ids = source.contactIds ?? [];
    for (let i = 0; i < ids.length; i += 2) {
      yield ids.slice(i, i + 2);
    }
  },
};

const fakeContacts = {
  isSuppressed: async () => false,
  buildTemplateContext: (c: Contact) => ({
    customer: { first_name: c.firstName, phone: c.phoneE164 },
  }),
};

// Boots AppModule plus the campaigns worker with fake messaging, segments and contacts, and drives
// the processors directly so each test controls exactly when orchestration and batches run.
export class CampaignsHarness {
  readonly t = new TestApp();
  tenant!: TestTenant;
  channelId!: string;
  orchestration!: CampaignOrchestrationProcessor;
  batches!: CampaignBatchProcessor;
  batchQueue!: Queue;
  orchestrationQueue!: Queue;
  events!: DomainEventPublisher;
  private phoneCounter = 100;

  resetFakes(): void {
    fakeMessaging.calls = [];
    fakeMessaging.failPhones.clear();
  }

  async init(): Promise<void> {
    const t = this.t;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, CampaignsWorkerModule],
    })
      .overrideProvider(MessagingService)
      .useValue(fakeMessaging)
      .overrideProvider(SegmentsService)
      .useValue(fakeSegments)
      .overrideProvider(ContactsService)
      .useValue(fakeContacts)
      .compile();
    t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    t.app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
    t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    t.app.useGlobalFilters(new HttpExceptionFilter());
    await t.app.init();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    this.orchestration = t.app.get(CampaignOrchestrationProcessor);
    this.batches = t.app.get(CampaignBatchProcessor);
    // The real workers are closed so the test drives the processors deterministically.
    await this.orchestration.worker.close(true);
    await this.batches.worker.close(true);
    this.batchQueue = t.app.get<Queue>(getQueueToken(QUEUES.CAMPAIGN_BATCH));
    this.orchestrationQueue = t.app.get<Queue>(getQueueToken(QUEUES.CAMPAIGN_ORCHESTRATION));
    this.events = t.app.get(DomainEventPublisher);
    await t.resetDatabase();
    this.tenant = await t.createTenant({ email: 'campaigns-owner@example.com' });
    this.channelId = (await t.createMockChannel(this.tenant.organizationId)).id;
  }

  createContacts = async (
    count: number,
    overrides: Partial<Contact>[] = [],
  ): Promise<Contact[]> => {
    const out: Contact[] = [];
    for (let i = 0; i < count; i += 1) {
      this.phoneCounter += 1;
      out.push(
        await this.t.prisma.contact.create({
          data: {
            organizationId: this.tenant.organizationId,
            phoneE164: `+9198765${String(this.phoneCounter).padStart(5, '0')}`,
            firstName: `User${this.phoneCounter}`,
            optInStatus: 'OPTED_IN',
            ...(overrides[i] ?? {}),
          } as never,
        }),
      );
    }
    return out;
  };

  createCampaign = async (contactIds: string[], extra: Record<string, unknown> = {}) => {
    const res = await this.t
      .http()
      .post('/api/v1/campaigns')
      .set(this.tenant.headers)
      .send({
        name: 'Welcome blast',
        channelId: this.channelId,
        audience: { contactIds },
        variableMapping: { body: 'Hi {{customer.first_name}}' },
        throttlePerSecond: 80,
        batchSize: 100,
        ...extra,
      })
      .expect(201);
    return res.body as { id: string; status: string };
  };

  start = async (id: string): Promise<void> => {
    await this.t.http().post(`/api/v1/campaigns/${id}/start`).set(this.tenant.headers).expect(200);
    const job = await this.orchestrationQueue.getJob(orchestrationJobId(id));
    if (!job) {
      throw new Error(`Orchestration job for campaign ${id} was not enqueued`);
    }
    await this.orchestration.process({ id: job.id, data: job.data } as Job);
  };

  runBatch = async (campaignId: string, jobId: string): Promise<Job> => {
    const job = await this.batchQueue.getJob(jobId);
    if (!job) {
      throw new Error(`Batch job ${jobId} for campaign ${campaignId} was not enqueued`);
    }
    await this.batches.process({ id: job.id, data: job.data, attemptsMade: 0 } as Job);
    return job;
  };

  recipients = (campaignId: string) => {
    return this.t.prisma.campaignRecipient.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'asc' },
    });
  };

  campaign = (id: string) => {
    return this.t.prisma.campaign.findUniqueOrThrow({ where: { id } });
  };
}
