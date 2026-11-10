import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { EncryptionService } from '../src/infra/crypto/encryption.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { AutomationWorkerModule } from '../src/modules/automation/automation-worker.module';
import { AutomationStepProcessor } from '../src/modules/automation/processors/automation-step.processor';
import { overrideAutomationDependencies } from '../src/modules/automation/testing/automation-fixtures';
import { GoogleSheetsConnector } from '../src/modules/integrations/connectors/google-sheets/google-sheets.connector';
import { TestApp, TestTenant } from './utils/test-app';

const SPREADSHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

// Records rows instead of calling Google; the real GoogleSheetsService still loads the
// integration, enforces the tenant and decrypts the refresh token.
const appended: Array<{ credentials: Record<string, string>; args: unknown[] }> = [];
const fakeConnector = {
  provider: 'GOOGLE_SHEETS',
  authType: 'oauth',
  supportedAuthTypes: ['oauth'],
  supportsWebhooks: false,
  appendValues: async (credentials: Record<string, string>, ...args: unknown[]) => {
    appended.push({ credentials, args });
    return { updatedRange: "'Leads'!A2:C2", updatedRows: 1 };
  },
};

describe('Automation Google Sheets node and workflow limits (e2e)', () => {
  const t = new TestApp();
  let processor: AutomationStepProcessor;
  let queue: Queue;
  let closeWorker: () => Promise<void>;
  let tenant: TestTenant;

  const overrides = (b: TestingModuleBuilder) =>
    overrideAutomationDependencies(b)
      .overrideProvider(GoogleSheetsConnector)
      .useValue(fakeConnector);

  beforeAll(async () => {
    await t.init((b) => overrides(b));
    await t.resetDatabase();
    const workerRef = await overrides(
      Test.createTestingModule({ imports: [AppModule, AutomationWorkerModule] }),
    ).compile();
    processor = workerRef.get(AutomationStepProcessor);
    queue = t.app.get<Queue>(getQueueToken(QUEUES.AUTOMATION));
    closeWorker = () => workerRef.close();
    await queue.obliterate({ force: true });
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    await closeWorker();
    await t.close();
  });

  async function drain(executionId: string): Promise<void> {
    for (let i = 0; i < 10; i += 1) {
      const jobs = (await queue.getJobs(['waiting', 'delayed', 'prioritized'])).filter(
        (j): j is Job => !!j && (j.data as { executionId: string }).executionId === executionId,
      );
      if (jobs.length === 0) return;
      jobs.sort((a, b) => a.data.sequence - b.data.sequence);
      await jobs[0].remove();
      await processor.process(jobs[0]);
    }
  }

  const sheetsDefinition = (integrationId: string) => ({
    entryNodeId: 't',
    nodes: [
      { id: 't', type: 'trigger', config: { type: 'api' } },
      {
        id: 's',
        type: 'google_sheets_append',
        config: {
          integrationId,
          spreadsheetId: SPREADSHEET,
          sheetName: 'Leads',
          columns: ['{{contact.firstName}}', '{{contact.phoneE164}}', '{{event.payload.source}}'],
        },
      },
      { id: 'e', type: 'end', config: {} },
    ],
    edges: [
      { id: 'e1', from: 't', to: 's' },
      { id: 'e2', from: 's', to: 'e' },
    ],
  });

  function createWorkflow(definition: unknown, name = 'wf') {
    return t
      .http()
      .post('/api/v1/automations')
      .set(tenant.headers)
      .send({ name, triggerType: 'api', definition });
  }

  it('appends a rendered row through the Google Sheets node', async () => {
    const integration = await t.prisma.integration.create({
      data: {
        organizationId: tenant.organizationId,
        provider: 'GOOGLE_SHEETS',
        name: 'Sheets',
        authType: 'oauth',
        status: 'CONNECTED',
        externalAccountId: 'ops@acme.com',
        credentialsCiphertext: t.app
          .get(EncryptionService)
          .encryptJson({ refreshToken: 'rt-secret' }).ciphertext,
      },
    });
    await t
      .http()
      .post('/api/v1/automations/validate')
      .set(tenant.headers)
      .send({ definition: { ...sheetsDefinition('not-a-uuid') } })
      .expect(200)
      .expect((res) => expect(res.body.valid).toBe(false));
    const created = await createWorkflow(sheetsDefinition(integration.id), 'sheets').expect(201);
    const wf = created.body.workflow;
    await t
      .http()
      .post(`/api/v1/automations/${wf.id}/versions/${wf.versions[0].id}/publish`)
      .set(tenant.headers)
      .expect(200);
    const contact = await t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: '+919800000901',
        firstName: 'Asha',
      },
    });
    const run = await t
      .http()
      .post(`/api/v1/automations/${wf.id}/trigger`)
      .set(tenant.headers)
      .send({ contactId: contact.id, payload: { source: 'landing-page' } })
      .expect(202);
    await drain(run.body.id);
    const execution = await t.prisma.workflowExecution.findUniqueOrThrow({
      where: { id: run.body.id },
      include: { steps: { orderBy: { sequence: 'asc' } } },
    });
    expect(execution.status).toBe('COMPLETED');
    expect(appended).toEqual([
      {
        credentials: { refreshToken: 'rt-secret' },
        args: [SPREADSHEET, 'Leads', ['Asha', '+919800000901', 'landing-page']],
      },
    ]);
    expect(execution.steps.find((s) => s.nodeId === 's')?.output).toMatchObject({
      updatedRows: 1,
      updatedRange: "'Leads'!A2:C2",
    });
  });

  it('enforces the free plan workflow limit on create and publish', async () => {
    const owner = await t.createTenant();
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(owner.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    const definition = {
      entryNodeId: 't',
      nodes: [
        { id: 't', type: 'trigger', config: { type: 'api' } },
        { id: 'e', type: 'end', config: {} },
      ],
      edges: [{ id: 'e1', from: 't', to: 'e' }],
    };
    const create = (name: string) =>
      t
        .http()
        .post('/api/v1/automations')
        .set(owner.headers)
        .send({ name, triggerType: 'api', definition });
    const ids: Array<{ id: string; versionId: string }> = [];
    for (const name of ['a', 'b', 'c']) {
      const res = await create(name).expect(201);
      ids.push({ id: res.body.workflow.id, versionId: res.body.workflow.versions[0].id });
    }
    const blocked = await create('d').expect(402);
    expect(blocked.body.error.details).toMatchObject({ kind: 'workflows', limit: 3 });
    for (const wf of ids) {
      await t
        .http()
        .post(`/api/v1/automations/${wf.id}/versions/${wf.versionId}/publish`)
        .set(owner.headers)
        .expect(200);
    }
    // Archiving frees a slot for a new draft, but the limit on active workflows still holds.
    await t.http().post(`/api/v1/automations/${ids[0].id}/archive`).set(owner.headers).expect(200);
    const extra = await create('e').expect(201);
    await t.prisma.workflow.update({ where: { id: ids[0].id }, data: { status: 'ACTIVE' } });
    await t
      .http()
      .post(
        `/api/v1/automations/${extra.body.workflow.id}/versions/${extra.body.workflow.versions[0].id}/publish`,
      )
      .set(owner.headers)
      .expect(402);
  });
});
