import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../src/infra/http/http-client.service';
import { MetaGraphClient } from '../src/modules/channels/providers/meta-cloud/meta-graph.client';
import { metaErrorFromResponse } from '../src/modules/channels/providers/provider.errors';
import { fakeGraph, fakeHttp, graphCalls, graphState, PHONE, WABA } from './channels.harness';
import { TestApp, TestTenant } from './utils/test-app';

describe('Embedded Signup with two step verification (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  const api = () => t.http();

  beforeAll(async () => {
    await t.init((b) =>
      b
        .overrideProvider(MetaGraphClient)
        .useValue(fakeGraph)
        .overrideProvider(HttpClientService)
        .useValue(fakeHttp),
    );
    await t.resetDatabase();
    tenant = await t.createTenant();
    t.app.get(ConfigService).set('meta.appId', '670843887433847');
  });

  afterAll(async () => {
    graphState.registerFailure = null;
    await t.close();
  });

  it('asks for the two step verification PIN and reuses the signup code', async () => {
    graphState.registerFailure = metaErrorFromResponse(400, {
      error: { code: 133005, message: 'Two step verification PIN Mismatch' },
    });
    graphCalls.length = 0;
    const path = '/api/v1/channels/meta-cloud/embedded-signup';
    const body = { code: 'AQD-signup-code-2fa', phoneNumberId: '106540352242923' };
    const first = await api().post(path).set(tenant.headers).send(body).expect(409);
    expect(first.body.error).toMatchObject({
      code: 'TWO_STEP_PIN_REQUIRED',
      details: { phoneNumberId: '106540352242923', wabaId: WABA },
    });
    const retry = await api()
      .post(path)
      .set(tenant.headers)
      .send({ ...body, pin: '123456' })
      .expect(409);
    expect(retry.body.error.code).toBe('TWO_STEP_PIN_INVALID');
    expect(graphCalls.filter((c) => c.path === 'oauth/access_token')).toHaveLength(1);
    const register = graphCalls.filter((c) => c.path.endsWith('/register'));
    expect((register[1].options?.body as { pin: string }).pin).toBe('123456');
    expect(await t.prisma.channel.count()).toBe(0);
    graphState.registerFailure = null;
  });

  it('completes once the correct PIN is supplied with the same code', async () => {
    graphCalls.length = 0;
    const res = await api()
      .post('/api/v1/channels/meta-cloud/embedded-signup')
      .set(tenant.headers)
      .send({ code: 'AQD-signup-code-2fa', phoneNumberId: PHONE, pin: '654321' })
      .expect(201);
    expect(res.body).toMatchObject({ provider: 'META_CLOUD', externalId: PHONE });
    expect(graphCalls.some((c) => c.path === 'oauth/access_token')).toBe(false);
    const register = graphCalls.find((c) => c.path === `${PHONE}/register`);
    expect((register?.options?.body as { pin: string }).pin).toBe('654321');
  });
});
