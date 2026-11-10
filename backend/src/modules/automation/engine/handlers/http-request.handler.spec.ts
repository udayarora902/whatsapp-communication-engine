import { HttpRequestHandler } from './http-request.handler';

describe('HttpRequestHandler', () => {
  const ctx = (config: Record<string, unknown>) =>
    ({
      node: { id: 'h', type: 'http_request', config },
      evaluation: { now: '', contact: { firstName: 'Asha' } },
      execution: { id: 'x' },
    }) as never;

  it('renders templates, enforces the public target and saves the response', async () => {
    const http = {
      requestJson: jest
        .fn()
        .mockResolvedValue({ status: 200, body: { ok: true }, rawBody: '{"ok":true}' }),
    };
    const handler = new HttpRequestHandler(http as never, { get: () => 'production' } as never);
    const result = await handler.execute(
      ctx({
        method: 'POST',
        url: 'https://api.example.com/x',
        body: { name: '{{contact.firstName}}' },
        saveAs: 'crm',
        allowPrivateTargets: true,
      }),
    );
    const [, options] = http.requestJson.mock.calls[0];
    expect(options.enforcePublicTarget).toBe(true);
    expect(options.body).toEqual({ name: 'Asha' });
    expect(result.contextPatch).toEqual({ crm: { status: 200, body: { ok: true } } });
  });

  it('caps large bodies and throws on 4xx', async () => {
    const big = 'x'.repeat(70 * 1024);
    const http = {
      requestJson: jest
        .fn()
        .mockResolvedValueOnce({ status: 200, body: big, rawBody: big })
        .mockResolvedValueOnce({ status: 404, body: '', rawBody: '' }),
    };
    const handler = new HttpRequestHandler(http as never, { get: () => 'test' } as never);
    const result = await handler.execute(
      ctx({ method: 'GET', url: 'https://a.example.com', saveAs: 'r' }),
    );
    expect((result.contextPatch?.r as { body: { truncated: boolean } }).body.truncated).toBe(true);
    await expect(
      handler.execute(ctx({ method: 'GET', url: 'https://a.example.com' })),
    ).rejects.toThrow('404');
  });
});
