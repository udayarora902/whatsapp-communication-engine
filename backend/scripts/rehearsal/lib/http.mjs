// Thin HTTP client over the global fetch. Every call returns the status, headers and parsed body
// so steps can assert on real outcomes, and failures carry enough context to print a useful line.

export const BASE_URL = (process.env.REHEARSAL_BASE_URL ?? 'http://localhost:3095').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 30_000;

export class HttpError extends Error {
  constructor(message, response) {
    super(message);
    this.response = response;
  }
}

function parseBody(text, contentType) {
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

// A session is a principal plus an optional organization. Steps pass sessions around instead of
// headers so switching between the owner, the agent and an API key stays explicit.
export function session({ token, organizationId, apiKey } = {}) {
  return { token, organizationId, apiKey };
}

export async function request(method, path, options = {}) {
  const { body, form, as, headers = {}, redirect = 'manual', expect } = options;
  const url = path.startsWith('http') ? path : `${BASE_URL}${path}`;
  const finalHeaders = { ...headers };
  if (as?.token) finalHeaders.authorization = `Bearer ${as.token}`;
  if (as?.organizationId) finalHeaders['x-organization-id'] = as.organizationId;
  if (as?.apiKey) finalHeaders['x-api-key'] = as.apiKey;
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    finalHeaders['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(url, {
    method,
    headers: finalHeaders,
    body: payload,
    redirect,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  const response = {
    method,
    path,
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    text,
    body: parseBody(text, res.headers.get('content-type') ?? ''),
  };
  if (expect !== undefined) {
    const allowed = Array.isArray(expect) ? expect : [expect];
    const success = expect === OK && response.status >= 200 && response.status < 300;
    if (!success && !allowed.includes(response.status)) {
      throw new HttpError(
        `${method} ${path} returned ${response.status}, expected ${allowed.join(' or ')}`,
        response,
      );
    }
  }
  return response;
}

// Any 2xx status. Steps pass an exact status only when the status itself is part of the contract.
export const OK = '2xx';

// Shorthands that assert the expected status and return the parsed body.
export async function get(path, as, expect = OK) {
  return (await request('GET', path, { as, expect })).body;
}

export async function post(path, body, as, expect = OK) {
  return (await request('POST', path, { body, as, expect })).body;
}

export async function patch(path, body, as, expect = OK) {
  return (await request('PATCH', path, { body, as, expect })).body;
}

export async function put(path, body, as, expect = OK) {
  return (await request('PUT', path, { body, as, expect })).body;
}

export function api(path) {
  return `/api/v1${path}`;
}

// Fails the current step. The context is either a response from request() or any value that shows
// what was observed instead, and is printed with the failure.
export function check(condition, message, context) {
  if (!condition) {
    const isResponse = context && typeof context === 'object' && 'status' in context && 'path' in context;
    const error = new HttpError(message, isResponse ? context : undefined);
    if (!isResponse && context !== undefined) {
      error.last = context;
    }
    throw error;
  }
}

export function items(page) {
  if (Array.isArray(page)) return page;
  if (page && Array.isArray(page.items)) return page.items;
  if (page && Array.isArray(page.data)) return page.data;
  return [];
}
