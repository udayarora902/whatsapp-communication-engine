import debugToken from '../src/modules/channels/providers/meta-cloud/fixtures/debug-token.response.json';
import phoneNumbers from '../src/modules/channels/providers/meta-cloud/fixtures/phone-numbers.response.json';
import instanceCreate from '../src/modules/channels/providers/evolution/fixtures/instance-create.response.json';
import connect from '../src/modules/channels/providers/evolution/fixtures/connect.response.json';

// Shared fakes for the channels onboarding suite: a Graph client keyed by path and an HTTP client
// that answers the Evolution gateway endpoints.
export const WABA = '102290129340398';
export const PHONE = '106540352242922';

export const graphState: { phoneFailure: unknown; registerFailure: unknown } = {
  phoneFailure: null,
  registerFailure: null,
};

export const graphCalls: Array<{
  path: string;
  token: string | null;
  options?: Record<string, unknown>;
}> = [];

export const fakeGraph = {
  version: 'v21.0',
  call: async (path: string, token: string | null, options?: Record<string, unknown>) => {
    graphCalls.push({ path, token, options });
    if (path === 'oauth/access_token') return { access_token: 'EAAG-business-token-0001' };
    if (path === 'debug_token') return debugToken;
    if (path === `${WABA}/phone_numbers`) return phoneNumbers;
    if (path.endsWith('/register') && graphState.registerFailure) throw graphState.registerFailure;
    if (path.endsWith('/register') || path.endsWith('/subscribed_apps')) return { success: true };
    if (path === PHONE) {
      if (graphState.phoneFailure) throw graphState.phoneFailure;
      return { id: PHONE, display_phone_number: '+91 98111 11111', quality_rating: 'GREEN' };
    }
    return {};
  },
};

export const httpCalls: Array<{ url: string; options: Record<string, unknown> }> = [];
export const fakeHttp = {
  requestJson: async (url: string, options: Record<string, unknown> = {}) => {
    httpCalls.push({ url, options });
    const path = new URL(url).pathname;
    let body: unknown = {};
    if (path === '/instance/create') body = instanceCreate;
    else if (path.startsWith('/instance/connect/')) body = connect;
    else if (path.startsWith('/message/sendText/')) body = { key: { id: 'BAE5EVOLUTION0001' } };
    return { status: 201, headers: {}, body, rawBody: '' };
  },
};
