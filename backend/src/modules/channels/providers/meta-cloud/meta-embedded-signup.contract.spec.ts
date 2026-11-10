import debugToken from './fixtures/debug-token.response.json';
import metaErrors from './fixtures/meta-errors.json';
import oauthToken from './fixtures/oauth-access-token.response.json';
import phoneNumbers from './fixtures/phone-numbers.response.json';
import { MetaEmbeddedSignupApi } from './meta-embedded-signup.api';
import { MetaGraphClient } from './meta-graph.client';

const BASE = 'https://graph.facebook.com/v21.0';
const BUSINESS_TOKEN = oauthToken.access_token;

function setup(body: unknown, status = 200) {
  const http = {
    requestJson: jest.fn().mockResolvedValue({ status, headers: {}, body, rawBody: '' }),
  };
  const config = {
    get: (key: string) =>
      ({
        'meta.graphApiVersion': 'v21.0',
        'meta.appId': '670843887433847',
        'meta.appSecret': 'app-secret',
      })[key],
  };
  const graph = new MetaGraphClient(http as never, config as never);
  return { http, graph, api: new MetaEmbeddedSignupApi(graph, config as never) };
}

describe('Meta Embedded Signup request contract', () => {
  it('exchanges the code without a bearer header and never retries the one time code', async () => {
    const { http, api } = setup(oauthToken);
    await expect(api.exchangeCode('AQD-signup-code')).resolves.toBe(BUSINESS_TOKEN);
    expect(http.requestJson).toHaveBeenCalledWith(
      `${BASE}/oauth/access_token?client_id=670843887433847&client_secret=app-secret&code=AQD-signup-code`,
      { method: 'GET', headers: {}, body: undefined, retries: 0, timeoutMs: 15000 },
    );
  });

  it('introspects the token with the app access token and reads shared WABA ids', async () => {
    const { http, api } = setup(debugToken);
    const info = await api.debugToken(BUSINESS_TOKEN);
    expect(http.requestJson).toHaveBeenCalledWith(
      `${BASE}/debug_token?input_token=${BUSINESS_TOKEN}`,
      {
        method: 'GET',
        headers: { authorization: 'Bearer 670843887433847|app-secret' },
        body: undefined,
        retries: 2,
        timeoutMs: 15000,
      },
    );
    expect(info).toMatchObject({ isValid: true, appId: '670843887433847' });
    expect(info.scopes).toContain('whatsapp_business_messaging');
    expect(info.granularScopes[0]).toEqual({
      scope: 'whatsapp_business_management',
      targetIds: ['102290129340398'],
    });
  });

  it('lists, registers and subscribes with the business token', async () => {
    const { http, api } = setup(phoneNumbers);
    const auth = { authorization: `Bearer ${BUSINESS_TOKEN}` };
    expect(await api.listPhoneNumbers('102290129340398', BUSINESS_TOKEN)).toHaveLength(2);
    expect(http.requestJson.mock.calls[0][0]).toBe(
      `${BASE}/102290129340398/phone_numbers?fields=id%2Cdisplay_phone_number%2Cverified_name%2Cquality_rating%2Cmessaging_limit_tier%2Cstatus`,
    );
    http.requestJson.mockResolvedValue({ status: 200, headers: {}, body: { success: true } });
    await expect(
      api.registerPhoneNumber('106540352242922', BUSINESS_TOKEN, '042137'),
    ).resolves.toBe(true);
    expect(http.requestJson).toHaveBeenLastCalledWith(`${BASE}/106540352242922/register`, {
      method: 'POST',
      headers: auth,
      body: { messaging_product: 'whatsapp', pin: '042137' },
      retries: 0,
      timeoutMs: 15000,
    });
    await expect(api.subscribeApp('102290129340398', BUSINESS_TOKEN)).resolves.toBe(true);
    expect(http.requestJson).toHaveBeenLastCalledWith(`${BASE}/102290129340398/subscribed_apps`, {
      method: 'POST',
      headers: auth,
      body: undefined,
      retries: 0,
      timeoutMs: 15000,
    });
  });

  it('fails with META_APP_NOT_CONFIGURED when the app credentials are missing', async () => {
    const http = { requestJson: jest.fn() };
    const config = { get: () => undefined };
    const api = new MetaEmbeddedSignupApi(
      new MetaGraphClient(http as never, config as never),
      config as never,
    );
    await expect(api.exchangeCode('AQD-signup-code')).rejects.toMatchObject({
      code: 'META_APP_NOT_CONFIGURED',
    });
    expect(http.requestJson).not.toHaveBeenCalled();
  });
});

// Stable application codes clients and processors key off. Changing a row here is a breaking change.
const EXPECTED: Record<number, [string, 'RETRYABLE' | 'TERMINAL']> = {
  0: ['AUTH_EXCEPTION', 'TERMINAL'],
  1: ['PROVIDER_UNKNOWN', 'RETRYABLE'],
  2: ['PROVIDER_UNAVAILABLE', 'RETRYABLE'],
  4: ['API_RATE_LIMITED', 'RETRYABLE'],
  10: ['PERMISSION_DENIED', 'TERMINAL'],
  100: ['INVALID_PARAMETER', 'TERMINAL'],
  190: ['TOKEN_EXPIRED', 'TERMINAL'],
  368: ['ACCOUNT_BLOCKED', 'TERMINAL'],
  80007: ['API_RATE_LIMITED', 'RETRYABLE'],
  130429: ['THROUGHPUT_LIMITED', 'RETRYABLE'],
  130472: ['EXPERIMENT_RECIPIENT', 'TERMINAL'],
  131000: ['PROVIDER_UNKNOWN', 'RETRYABLE'],
  131005: ['ACCESS_DENIED', 'TERMINAL'],
  131008: ['MISSING_PARAMETER', 'TERMINAL'],
  131009: ['INVALID_PARAMETER', 'TERMINAL'],
  131016: ['PROVIDER_UNAVAILABLE', 'RETRYABLE'],
  131021: ['RECIPIENT_IS_SENDER', 'TERMINAL'],
  131026: ['MESSAGE_UNDELIVERABLE', 'TERMINAL'],
  131031: ['ACCOUNT_LOCKED', 'TERMINAL'],
  131037: ['DISPLAY_NAME_NOT_APPROVED', 'TERMINAL'],
  131042: ['PAYMENT_ISSUE', 'TERMINAL'],
  131045: ['PHONE_NOT_REGISTERED', 'TERMINAL'],
  131047: ['REENGAGEMENT_REQUIRED', 'TERMINAL'],
  131048: ['SPAM_RATE_LIMITED', 'RETRYABLE'],
  131049: ['MARKETING_LIMIT_REACHED', 'TERMINAL'],
  131051: ['UNSUPPORTED_MESSAGE_TYPE', 'TERMINAL'],
  131052: ['MEDIA_DOWNLOAD_FAILED', 'TERMINAL'],
  131053: ['MEDIA_UPLOAD_FAILED', 'TERMINAL'],
  131056: ['PAIR_RATE_LIMITED', 'RETRYABLE'],
  131057: ['ACCOUNT_IN_MAINTENANCE', 'RETRYABLE'],
  132000: ['TEMPLATE_PARAM_MISMATCH', 'TERMINAL'],
  132001: ['TEMPLATE_NOT_FOUND', 'TERMINAL'],
  132005: ['TEMPLATE_TEXT_TOO_LONG', 'TERMINAL'],
  132007: ['TEMPLATE_POLICY_VIOLATION', 'TERMINAL'],
  132012: ['TEMPLATE_PARAM_FORMAT_MISMATCH', 'TERMINAL'],
  132015: ['TEMPLATE_PAUSED', 'TERMINAL'],
  132016: ['TEMPLATE_DISABLED', 'TERMINAL'],
  132068: ['FLOW_BLOCKED', 'TERMINAL'],
  132069: ['FLOW_THROTTLED', 'RETRYABLE'],
  133000: ['INCOMPLETE_DEREGISTRATION', 'TERMINAL'],
  133004: ['SERVER_TEMPORARILY_UNAVAILABLE', 'RETRYABLE'],
  133010: ['PHONE_NOT_REGISTERED', 'TERMINAL'],
  135000: ['PROVIDER_UNKNOWN', 'RETRYABLE'],
};

describe('Meta error mapping contract', () => {
  it('covers every documented code in the fixture', () => {
    expect(metaErrors.map((e) => e.body.error.code).sort((a, b) => a - b)).toEqual(
      Object.keys(EXPECTED)
        .map(Number)
        .sort((a, b) => a - b),
    );
  });

  it.each(metaErrors.map((e) => [e.body.error.code, e] as const))(
    'maps Meta error %i to a stable ProviderError',
    async (code, fixture) => {
      const { graph } = setup(fixture.body, fixture.httpStatus);
      const [appCode, kind] = EXPECTED[code];
      await expect(graph.call('106540352242922/messages', 'token')).rejects.toMatchObject({
        name: 'ProviderError',
        code: appCode,
        kind,
        providerCode: code,
        httpStatus: fixture.httpStatus,
        details: { fbtraceId: fixture.body.error.fbtrace_id, type: 'OAuthException' },
      });
    },
  );

  it('opens the circuit after repeated outages and fails fast without calling Meta', async () => {
    const { http, graph } = setup({ error: { code: 2, message: 'down' } }, 503);
    for (let i = 0; i < 10; i += 1) {
      await expect(graph.call('me', 'token')).rejects.toMatchObject({
        code: 'PROVIDER_UNAVAILABLE',
      });
    }
    http.requestJson.mockClear();
    await expect(graph.call('me', 'token')).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      kind: 'RETRYABLE',
      message: expect.stringContaining('circuit is open'),
    });
    expect(http.requestJson).not.toHaveBeenCalled();
  });

  it('does not open the circuit for tenant errors such as expired tokens', async () => {
    const { http, graph } = setup({ error: { code: 190, message: 'expired' } }, 401);
    for (let i = 0; i < 12; i += 1) {
      await expect(graph.call('me', 'token')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
    }
    expect(http.requestJson).toHaveBeenCalledTimes(12);
  });

  it('maps network failures to a retryable provider error', async () => {
    const { http, graph } = setup({});
    http.requestJson.mockRejectedValue(new Error('ECONNRESET'));
    await expect(graph.call('me', 'token')).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      kind: 'RETRYABLE',
    });
  });
});
