import { createHmac, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import type request from 'supertest';
import { AppModule } from '../../../app.module';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { EncryptionService } from '../../../infra/crypto/encryption.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { QUEUES } from '../../../infra/queue/queue-names';
import { IntegrationEventProcessingService } from '../../integrations/integration-event-processing.service';
import { AutomationWorkerModule } from '../automation-worker.module';
import { AutomationStepProcessor } from '../processors/automation-step.processor';
import { codOrderPayload } from '../../integrations/testing/shopify-fixtures';
import { CommerceFakes } from './commerce-fakes';

type HttpFactory = () => ReturnType<typeof request>;

// Drives the commerce flow e2e suite: signed provider webhooks, template installs and the
// automation queue, deterministically. Not imported by production code.
export class CommerceFlowHarness extends CommerceFakes {
  processor!: AutomationStepProcessor;
  queue!: Queue;
  private closeWorker: () => Promise<void> = async () => undefined;

  // The worker graph is compiled without init so BullMQ workers never start; jobs are fed to the
  // processor by drain().
  async start(app: INestApplication): Promise<void> {
    const workerRef = await this.overrides(
      Test.createTestingModule({ imports: [AppModule, AutomationWorkerModule] }),
    ).compile();
    this.processor = workerRef.get(AutomationStepProcessor);
    this.queue = app.get<Queue>(getQueueToken(QUEUES.AUTOMATION));
    this.closeWorker = () => workerRef.close();
    await this.queue.obliterate({ force: true });
  }

  close(): Promise<void> {
    return this.closeWorker();
  }

  async connectStores(app: INestApplication, organizationId: string, secret: string) {
    const prisma = app.get(PrismaService);
    const encryption = app.get(EncryptionService);
    const base = { organizationId, status: 'CONNECTED' as const };
    const shop = await prisma.integration.create({
      data: {
        ...base,
        provider: 'SHOPIFY',
        name: 'Store',
        authType: 'oauth',
        externalAccountId: 'acme.myshopify.com',
        credentialsCiphertext: encryption.encryptJson({
          shop: 'acme.myshopify.com',
          accessToken: 'shpat_test',
        }).ciphertext,
        webhookSecretCiphertext: encryption.encrypt(secret).ciphertext,
      },
    });
    const razorpay = await prisma.integration.create({
      data: {
        ...base,
        provider: 'RAZORPAY',
        name: 'Razorpay',
        authType: 'webhook_secret',
        credentialsCiphertext: encryption.encryptJson({ keyId: 'rzp_k', keySecret: 'rzp_s' })
          .ciphertext,
        webhookSecretCiphertext: encryption.encrypt(secret).ciphertext,
      },
    });
    this.secret = secret;
    this.stores = { shopId: shop.id, razorpayId: razorpay.id };
    return this.stores;
  }

  private webhookSeq = 0;
  private secret = '';
  stores = { shopId: '', razorpayId: '' };

  // Delivers a cash on delivery orders/create webhook for a new customer phone.
  async codOrder(http: HttpFactory, app: INestApplication, id: number, phone: string) {
    const payload = codOrderPayload({
      id,
      name: `#${id}`,
      customer: { id: id + 1, first_name: 'Priya', phone },
      shipping_address: { city: 'Pune', zip: '411001', phone },
    });
    const outcome = await this.deliver(http, app, 'shopify', payload, 'orders/create');
    if (outcome !== 'PROCESSED') throw new Error(`Order ${id} was not processed: ${outcome}`);
    return payload;
  }

  async status(app: INestApplication, executionId: string) {
    const row = await app
      .get(PrismaService)
      .workflowExecution.findUniqueOrThrow({ where: { id: executionId } });
    return row.status;
  }

  // Posts a signed webhook through HTTP and runs the integration event processor on it.
  async deliver(
    http: HttpFactory,
    app: INestApplication,
    provider: 'shopify' | 'razorpay',
    payload: object,
    topic = '',
  ) {
    const input = {
      provider,
      secret: this.secret,
      integrationId: provider === 'shopify' ? this.stores.shopId : this.stores.razorpayId,
    };
    const body = JSON.stringify(payload);
    const hmac = createHmac('sha256', input.secret).update(body);
    this.webhookSeq += 1;
    const req = http()
      .post(`/api/v1/webhooks/integrations/${input.provider}/${input.integrationId}`)
      .set('content-type', 'application/json');
    if (input.provider === 'shopify') {
      req
        .set('x-shopify-topic', topic)
        .set('x-shopify-webhook-id', `wh-${this.webhookSeq}`)
        .set('x-shopify-hmac-sha256', hmac.digest('base64'));
    } else {
      req
        .set('x-razorpay-event-id', `evt-${this.webhookSeq}`)
        .set('x-razorpay-signature', hmac.digest('hex'));
    }
    const res = await req.send(body).expect(200);
    if (!res.body.eventId) return res.body;
    return app.get(IntegrationEventProcessingService).processEvent(res.body.eventId as string);
  }

  // Installs a template as a draft (version 1) and publishes it.
  async install(
    http: HttpFactory,
    headers: Record<string, string>,
    key: string,
    inputs: Record<string, unknown>,
  ): Promise<string> {
    const res = await http()
      .post(`/api/v1/automations/templates/${key}/install`)
      .set(headers)
      .send({ inputs })
      .expect(201);
    if (res.body.status !== 'DRAFT' || res.body.versions[0].version !== 1) {
      throw new Error(`Template ${key} was not installed as a version 1 draft`);
    }
    await http()
      .post(`/api/v1/automations/${res.body.id}/versions/${res.body.versions[0].id}/publish`)
      .set(headers)
      .expect(200);
    return res.body.id as string;
  }

  async waitForExecution(app: INestApplication, where: Record<string, unknown>) {
    const prisma = app.get(PrismaService);
    for (let i = 0; i < 40; i += 1) {
      const execution = await prisma.workflowExecution.findFirst({
        where,
        orderBy: { startedAt: 'desc' },
      });
      if (execution) return execution;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`No execution matched ${JSON.stringify(where)}`);
  }

  // Runs queued step jobs (including delayed waits) in sequence order. Wait timeouts are left
  // alone so a test decides explicitly when a reply window expires.
  async drain(executionId: string, max = 30): Promise<void> {
    for (let i = 0; i < max; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const jobs = (await this.queue.getJobs(['waiting', 'delayed', 'prioritized'])).filter(
        (j): j is Job =>
          !!j &&
          j.name === 'step' &&
          (j.data as { executionId: string }).executionId === executionId,
      );
      if (jobs.length === 0) return;
      jobs.sort((a, b) => a.data.sequence - b.data.sequence);
      await jobs[0].remove();
      await this.processor.process(jobs[0]);
    }
  }

  async fireTimeout(executionId: string): Promise<void> {
    const jobs = (await this.queue.getJobs(['delayed', 'waiting'])).filter(
      (j): j is Job =>
        !!j &&
        j.name === 'wait_timeout' &&
        (j.data as { executionId: string }).executionId === executionId,
    );
    jobs.sort((a, b) => b.data.sequence - a.data.sequence);
    if (!jobs[0]) throw new Error('No wait timeout is pending');
    await jobs[0].remove();
    await this.processor.process(jobs[0]);
  }

  publishReply(
    app: INestApplication,
    organizationId: string,
    contactId: string,
    reply: { id: string; title: string } | null,
    contextMessageId: string | null,
  ): void {
    app.get(DomainEventPublisher).publish(EVENTS.MESSAGE_RECEIVED, organizationId, {
      messageId: randomUUID(),
      contactId,
      type: reply ? 'BUTTON' : 'TEXT',
      text: reply?.title ?? 'hello',
      reply: reply ? { kind: 'template_button', ...reply } : null,
      contextMessageId,
      contextCampaignId: null,
    });
  }

  messagesFor(executionId: string) {
    return this.messages.filter((m) => m.executionId === executionId);
  }

  calls(fragment: string, method?: string) {
    return this.http.filter((c) => c.url.includes(fragment) && (!method || c.method === method));
  }

  graphqlCalls(mutation: string) {
    return this.calls('/graphql.json').filter((c) => String(c.body.query).includes(mutation));
  }
}
