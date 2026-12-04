import { TestApp } from './utils/test-app';

// The OAuth callback is opened by the merchant's browser, so every outcome must be a redirect back
// into the app, never a JSON body or an error page on the API origin.
describe('Integration OAuth callback (e2e)', () => {
  const t = new TestApp();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
  });

  afterAll(async () => {
    await t.close();
  });

  it('redirects a denied consent back to the integrations page', async () => {
    const res = await t
      .http()
      .get('/api/v1/integrations/oauth/shopify/callback?error=access_denied')
      .expect(302);
    expect(res.headers.location).toBe(
      'http://localhost:3001/settings/integrations?error=OAUTH_DENIED',
    );
  });

  it('redirects an incomplete callback back to the integrations page', async () => {
    const res = await t
      .http()
      .get('/api/v1/integrations/oauth/shopify/callback?code=abc')
      .expect(302);
    expect(res.headers.location).toBe(
      'http://localhost:3001/settings/integrations?error=OAUTH_INCOMPLETE',
    );
  });

  it('redirects an unknown or expired state with its error code', async () => {
    const res = await t
      .http()
      .get(
        '/api/v1/integrations/oauth/shopify/callback?code=abc&state=not-a-real-state&shop=demo.myshopify.com',
      )
      .expect(302);
    expect(res.headers.location).toMatch(
      /^http:\/\/localhost:3001\/settings\/integrations\?error=[A-Z_]+$/,
    );
  });
});
