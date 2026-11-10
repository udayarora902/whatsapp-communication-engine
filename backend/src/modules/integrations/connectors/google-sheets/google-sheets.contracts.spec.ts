import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../../../../infra/crypto/encryption.service';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import { RedisService } from '../../../../infra/redis/redis.service';
import { emailFromIdToken, GoogleOAuthClient } from './google-oauth.client';
import { GoogleSheetsConnector, sheetRange } from './google-sheets.connector';

const SPREADSHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

function setup(responses: Array<{ status: number; body: unknown }>) {
  const store = new Map<string, string>();
  const requestJson = jest.fn();
  for (const r of responses) {
    requestJson.mockResolvedValueOnce({ ...r, headers: {}, rawBody: '' });
  }
  const http = { requestJson } as unknown as HttpClientService;
  const values: Record<string, string> = {
    'auth.googleClientId': 'client-id.apps.googleusercontent.com',
    'auth.googleClientSecret': 'client-secret',
    appUrl: 'https://api.example.com/',
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  const redis = {
    key: (...parts: string[]) => ['wce', ...parts].join(':'),
    del: jest.fn(async (key: string) => void store.delete(key)),
    client: {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    },
  } as unknown as RedisService;
  const encryption = {
    encrypt: (plain: string) => ({ ciphertext: `enc(${plain})` }),
    decrypt: (cipher: string) => cipher.replace(/^enc\((.*)\)$/, '$1'),
  } as unknown as EncryptionService;
  const oauth = new GoogleOAuthClient(http, config, redis, encryption);
  return { oauth, connector: new GoogleSheetsConnector(http, oauth), requestJson, redis, store };
}

describe('Google Sheets connector contracts', () => {
  it('builds an offline consent install url with the spreadsheets scope', () => {
    const { oauth } = setup([]);
    const url = new URL(oauth.installUrl('state-1'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-id.apps.googleusercontent.com',
      redirect_uri: 'https://api.example.com/api/v1/integrations/oauth/google-sheets/callback',
      response_type: 'code',
      scope: 'openid email https://www.googleapis.com/auth/spreadsheets',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: 'state-1',
    });
  });

  it('exchanges the code, caches the access token and labels the account by email', async () => {
    const idToken = `x.${Buffer.from(JSON.stringify({ email: 'ops@acme.com' })).toString('base64url')}.y`;
    const { connector, requestJson, redis } = setup([
      {
        status: 200,
        body: { access_token: 'at-1', expires_in: 3600, refresh_token: 'rt-1', id_token: idToken },
      },
    ]);
    const result = await connector.completeOAuth({ code: 'code-1', state: 's', query: {} });
    expect(result.credentials).toEqual({ refreshToken: 'rt-1' });
    expect(result.externalAccountId).toBe('ops@acme.com');
    expect(requestJson).toHaveBeenCalledWith('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body:
        'code=code-1&client_id=client-id.apps.googleusercontent.com&client_secret=client-secret' +
        '&redirect_uri=https%3A%2F%2Fapi.example.com%2Fapi%2Fv1%2Fintegrations%2Foauth%2Fgoogle-sheets%2Fcallback' +
        '&grant_type=authorization_code',
      timeoutMs: 10000,
      retries: 1,
    });
    expect(redis.client.set).toHaveBeenCalledWith(
      expect.stringMatching(/^wce:integrations:google:access-token:[0-9a-f]{32}$/),
      'enc(at-1)',
      'EX',
      3540,
    );
  });

  it('refreshes the access token on demand and reuses the cached one', async () => {
    const { oauth, requestJson } = setup([
      { status: 200, body: { access_token: 'at-2', expires_in: 1800 } },
    ]);
    expect(await oauth.accessToken('rt-1')).toBe('at-2');
    expect(await oauth.accessToken('rt-1')).toBe('at-2');
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(requestJson.mock.calls[0][1].body).toBe(
      'client_id=client-id.apps.googleusercontent.com&client_secret=client-secret' +
        '&refresh_token=rt-1&grant_type=refresh_token',
    );
  });

  it('appends a row with the exact Sheets v4 request', async () => {
    const { connector, requestJson } = setup([
      { status: 200, body: { access_token: 'at-3', expires_in: 3600 } },
      { status: 200, body: { updates: { updatedRange: "'Leads'!A5:C5", updatedRows: 1 } } },
    ]);
    const result = await connector.appendValues({ refreshToken: 'rt-1' }, SPREADSHEET, 'Leads', [
      'Asha',
      '+919876543210',
      42,
    ]);
    expect(result).toEqual({ updatedRange: "'Leads'!A5:C5", updatedRows: 1 });
    expect(requestJson).toHaveBeenLastCalledWith(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET}/values/'Leads'!A1:append` +
        '?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',
      {
        method: 'POST',
        headers: { authorization: 'Bearer at-3' },
        body: { majorDimension: 'ROWS', values: [['Asha', '+919876543210', 42]] },
        timeoutMs: 15000,
        retries: 1,
      },
    );
  });

  it('retries once with a fresh token after a 401 and maps 5xx to retryable', async () => {
    const { connector, requestJson } = setup([
      { status: 200, body: { access_token: 'stale', expires_in: 3600 } },
      { status: 401, body: {} },
      { status: 200, body: { access_token: 'fresh', expires_in: 3600 } },
      { status: 503, body: {} },
    ]);
    await expect(
      connector.appendValues({ refreshToken: 'rt-1' }, SPREADSHEET, 'Sheet1', ['x']),
    ).rejects.toMatchObject({ name: 'IntegrationRetryableError' });
    expect(requestJson.mock.calls[3][1].headers).toEqual({ authorization: 'Bearer fresh' });
  });

  it('validates credentials by reading spreadsheet metadata', async () => {
    const { connector, requestJson } = setup([
      { status: 200, body: { access_token: 'at-4', expires_in: 3600 } },
      {
        status: 200,
        body: { properties: { title: 'CRM' }, sheets: [{ properties: { title: 'Leads' } }] },
      },
    ]);
    const result = await connector.validateCredentials(
      { refreshToken: 'rt-1' },
      { spreadsheetId: SPREADSHEET },
    );
    expect(result).toEqual({ ok: true, details: { title: 'CRM', sheets: ['Leads'] } });
    expect(requestJson.mock.calls[1][0]).toBe(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET}` +
        '?fields=spreadsheetId,properties.title,sheets.properties.title',
    );
  });

  it('quotes sheet names and tolerates malformed id tokens', () => {
    expect(sheetRange("Bob's leads")).toBe("'Bob''s leads'!A1");
    expect(emailFromIdToken('not-a-jwt')).toBeUndefined();
  });
});
