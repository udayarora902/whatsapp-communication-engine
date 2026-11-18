import flowPreview from './fixtures/flow-preview.response.json';
import flowStatus from './fixtures/flow-status.response.json';
import { MetaFlowsApi } from './meta-flows.api';
import { MetaGraphClient } from './meta-graph.client';
import { buildMultipartBody } from './meta-multipart';

jest.mock('undici', () => ({ request: jest.fn() }));

const BASE = 'https://graph.facebook.com/v21.0';
const TOKEN = 'EAAG-test-token';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const FLOW = '1243586047183652';
const ctx = {
  channelId: 'chan-1',
  organizationId: 'org-1',
  externalId: '106540352242922',
  wabaId: '102290129340398',
  settings: {},
  credentials: { access_token: TOKEN },
};

function setup(body: unknown) {
  const http = {
    requestJson: jest.fn().mockResolvedValue({ status: 200, headers: {}, body, rawBody: '' }),
  };
  const config = { get: (key: string) => ({ 'meta.graphApiVersion': 'v21.0' })[key] };
  return { http, api: new MetaFlowsApi(new MetaGraphClient(http as never, config as never)) };
}

describe('Meta Flows API request contract', () => {
  it('creates a flow on the WABA', async () => {
    const { http, api } = setup({ id: FLOW });
    await expect(
      api.createFlow(ctx, { name: 'lead_capture', categories: ['LEAD_GENERATION'] }),
    ).resolves.toEqual({ id: FLOW });
    expect(http.requestJson).toHaveBeenCalledWith(`${BASE}/102290129340398/flows`, {
      method: 'POST',
      headers: AUTH,
      body: { name: 'lead_capture', categories: ['LEAD_GENERATION'] },
      retries: 0,
      timeoutMs: 15000,
    });
  });

  it('uploads flow.json as a multipart FLOW_JSON asset', async () => {
    const { http, api } = setup({ success: true, validation_errors: [] });
    const json = '{"version":"6.0","screens":[]}';
    await expect(api.uploadFlowJson(ctx, FLOW, json)).resolves.toEqual({
      success: true,
      validationErrors: [],
    });
    const [url, options] = http.requestJson.mock.calls[0];
    expect(url).toBe(`${BASE}/${FLOW}/assets`);
    const contentType = options.headers['content-type'] as string;
    const boundary = contentType.replace('multipart/form-data; boundary=', '');
    expect(options).toMatchObject({ method: 'POST', retries: 0 });
    expect(options.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(options.body).toBe(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="flow.json"\r\n' +
        'Content-Type: application/json\r\n\r\n' +
        `${json}\r\n` +
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="name"\r\n\r\nflow.json\r\n' +
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="asset_type"\r\n\r\nFLOW_JSON\r\n' +
        `--${boundary}--\r\n`,
    );
  });

  it('builds deterministic multipart bodies for a given boundary', () => {
    expect(buildMultipartBody([{ name: 'a"b', value: 'x' }], 'B')).toEqual({
      body: '--B\r\nContent-Disposition: form-data; name="a_b"\r\n\r\nx\r\n--B--\r\n',
      contentType: 'multipart/form-data; boundary=B',
    });
  });

  it('reads status and validation errors', async () => {
    const { http, api } = setup(flowStatus);
    const status = await api.getFlow(ctx, FLOW);
    expect(http.requestJson).toHaveBeenCalledWith(
      `${BASE}/${FLOW}?fields=id%2Cname%2Ccategories%2Cstatus%2Cvalidation_errors%2Cjson_version`,
      { method: 'GET', headers: AUTH, body: undefined, retries: 2, timeoutMs: 15000 },
    );
    expect(status).toMatchObject({ id: FLOW, status: 'DRAFT', jsonVersion: '6.0' });
    expect(status.validationErrors[0]).toEqual({
      error: 'INVALID_PROPERTY_VALUE',
      errorType: 'FLOW_JSON_ERROR',
      message: "Invalid value found for property 'type'.",
      lineStart: 10,
      lineEnd: 10,
      columnStart: 21,
      columnEnd: 34,
    });
  });

  it('publishes, deprecates and deletes flows', async () => {
    const { http, api } = setup({ success: true });
    await api.publish(ctx, FLOW);
    await api.deprecate(ctx, FLOW);
    await api.deleteFlow(ctx, FLOW);
    expect(http.requestJson.mock.calls.map(([url, o]) => [url, o.method, o.body])).toEqual([
      [`${BASE}/${FLOW}/publish`, 'POST', undefined],
      [`${BASE}/${FLOW}/deprecate`, 'POST', undefined],
      [`${BASE}/${FLOW}`, 'DELETE', undefined],
    ]);
  });

  it('fetches a preview url without invalidating it', async () => {
    const { http, api } = setup(flowPreview);
    await expect(api.getPreview(ctx, FLOW)).resolves.toEqual({
      previewUrl: flowPreview.preview.preview_url,
      expiresAt: flowPreview.preview.expires_at,
    });
    expect(http.requestJson.mock.calls[0][0]).toBe(
      `${BASE}/${FLOW}?fields=preview.invalidate%28false%29`,
    );
  });
});
