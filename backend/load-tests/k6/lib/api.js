import http from 'k6/http';
import { check, fail } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const API = `${BASE_URL}/api/v1`;

export function json(res) {
  try {
    return res.json();
  } catch (_) {
    return null;
  }
}

function params(token, organizationId, tag) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (organizationId) headers['x-organization-id'] = organizationId;
  return { headers, tags: tag ? { name: tag } : {} };
}

export function get(path, ctx, tag) {
  return http.get(`${API}${path}`, params(ctx.token, ctx.organizationId, tag || path));
}

export function post(path, body, ctx, tag) {
  return http.post(`${API}${path}`, JSON.stringify(body), params(ctx && ctx.token, ctx && ctx.organizationId, tag || path));
}

// Creates one tenant with a mock WhatsApp channel and a pool of contacts so every scenario runs
// against realistic data without touching any external provider.
export function provisionTenant(contactCount) {
  const email = `load-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const reg = post('/auth/register', {
    email,
    password: 'load-test-password-1',
    fullName: 'Load Test',
    organizationName: 'Load Test Org',
  });
  if (reg.status !== 201) fail(`register failed with ${reg.status}: ${reg.body}`);
  const body = json(reg);
  const ctx = { token: body.tokens.accessToken, organizationId: body.organization.id };

  const channel = post('/channels/mock', { name: 'Load mock', settings: { ignoreServiceWindow: true } }, ctx);
  if (channel.status !== 201) fail(`mock channel failed with ${channel.status}: ${channel.body}`);
  ctx.channelId = json(channel).id;

  ctx.contactIds = [];
  for (let i = 0; i < contactCount; i += 1) {
    const phone = `+9198${String(10000000 + i).padStart(8, '0')}`;
    const res = post('/contacts', { phone, firstName: `Load${i}`, optInStatus: 'OPTED_IN' }, ctx, '/contacts:create');
    const contact = json(res);
    if (contact && contact.id) ctx.contactIds.push(contact.id);
  }
  check(ctx.contactIds, { 'contacts provisioned': (ids) => ids.length > 0 });
  return ctx;
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}
