import { EmbeddedSignupService } from './embedded-signup.service';
import { ProviderError } from './providers/provider.errors';

const WABA = '102290129340398';
const PHONE = '106540352242922';

function setup() {
  const store = new Map<string, string>();
  const redis = {
    key: (...parts: string[]) => ['wce', ...parts].join(':'),
    client: {
      get: jest.fn(async (k: string) => store.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
    },
    del: jest.fn(async (k: string) => {
      store.delete(k);
    }),
  };
  const encryption = {
    encrypt: (plain: string) => ({ ciphertext: `enc:${plain}`, keyVersion: 1 }),
    decrypt: (cipher: string) => cipher.slice(4),
  };
  const api = {
    appCredentials: jest.fn(),
    exchangeCode: jest.fn().mockResolvedValue('EAAG-token'),
    debugToken: jest.fn().mockResolvedValue({
      isValid: true,
      scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
      granularScopes: [{ scope: 'whatsapp_business_management', targetIds: [WABA] }],
    }),
    listPhoneNumbers: jest
      .fn()
      .mockResolvedValue([{ phoneNumberId: PHONE, displayPhoneNumber: '+91 98111 11111' }]),
    registerPhoneNumber: jest.fn(),
    subscribeApp: jest.fn().mockResolvedValue(true),
  };
  const channels = {
    assertCanCreate: jest.fn(),
    assertExternalIdFree: jest.fn(),
    createMetaCloud: jest.fn().mockResolvedValue({ id: 'chan-1' }),
    get: jest.fn().mockResolvedValue({ id: 'chan-1' }),
  };
  const credentials = { store: jest.fn() };
  const prisma = {
    whatsAppAccount: { updateMany: jest.fn() },
    whatsAppPhoneNumber: { updateMany: jest.fn() },
  };
  const service = new EmbeddedSignupService(
    api as never,
    channels as never,
    credentials as never,
    prisma as never,
    { get: () => undefined } as never,
    redis as never,
    encryption as never,
  );
  return { service, api, credentials, redis, store };
}

const pinMismatch = () =>
  new ProviderError('Two step verification PIN Mismatch', {
    code: 'PROVIDER_REJECTED',
    kind: 'TERMINAL',
    providerCode: 133005,
  });

describe('Embedded Signup with two step verification', () => {
  it('asks for the PIN with 409 and completes on retry with the same code', async () => {
    const { service, api, credentials, store } = setup();
    api.registerPhoneNumber.mockRejectedValueOnce(pinMismatch());
    await expect(service.complete('org-1', { code: 'AQD-code-0001' })).rejects.toMatchObject({
      code: 'TWO_STEP_PIN_REQUIRED',
      status: 409,
      details: { phoneNumberId: PHONE, wabaId: WABA, retryWindowSeconds: 600 },
    });
    expect([...store.values()]).toEqual(['enc:EAAG-token']);

    api.registerPhoneNumber.mockResolvedValueOnce(true);
    await service.complete('org-1', { code: 'AQD-code-0001', pin: '424242' });
    expect(api.exchangeCode).toHaveBeenCalledTimes(1);
    expect(api.registerPhoneNumber).toHaveBeenLastCalledWith(PHONE, 'EAAG-token', '424242');
    expect(credentials.store).toHaveBeenCalledWith('chan-1', 'registration_pin', '424242');
    expect(store.size).toBe(0);
  });

  it('reports a wrong PIN and PIN throttling distinctly', async () => {
    const { service, api } = setup();
    api.registerPhoneNumber.mockRejectedValueOnce(pinMismatch());
    await expect(
      service.complete('org-1', { code: 'AQD-code-0002', pin: '000000' }),
    ).rejects.toMatchObject({ code: 'TWO_STEP_PIN_INVALID', status: 409 });
    api.registerPhoneNumber.mockRejectedValueOnce(
      new ProviderError('Too many attempts', {
        code: 'PROVIDER_REJECTED',
        kind: 'TERMINAL',
        providerCode: 133008,
      }),
    );
    await expect(
      service.complete('org-1', { code: 'AQD-code-0002', pin: '000000' }),
    ).rejects.toMatchObject({ code: 'TWO_STEP_PIN_RATE_LIMITED', status: 429 });
  });
});
