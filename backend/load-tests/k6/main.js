import { check, sleep } from 'k6';
import { get, pick, post, provisionTenant } from './lib/api.js';

// Scenarios model the platform's hot paths. Thresholds encode the SLOs from the PRD:
// P95 below 300 ms for ordinary database backed API calls and under 1 percent errors.
const RATE = Number(__ENV.RATE || 20);
const DURATION = __ENV.DURATION || '1m';
const CONTACTS = Number(__ENV.CONTACTS || 50);

export const options = {
  setupTimeout: '5m',
  scenarios: {
    agent_reads: {
      executor: 'constant-arrival-rate',
      exec: 'agentReads',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
    api_sends: {
      executor: 'constant-arrival-rate',
      exec: 'apiSends',
      rate: Math.max(1, Math.floor(RATE / 2)),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 10,
      maxVUs: 100,
    },
    inbound_webhooks: {
      executor: 'constant-arrival-rate',
      exec: 'inboundWebhooks',
      rate: Math.max(1, Math.floor(RATE / 2)),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 10,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{scenario:agent_reads}': ['p(95)<300', 'p(99)<800'],
    'http_req_duration{scenario:api_sends}': ['p(95)<300', 'p(99)<800'],
    'http_req_duration{scenario:inbound_webhooks}': ['p(95)<200', 'p(99)<500'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  return provisionTenant(CONTACTS);
}

export function agentReads(ctx) {
  const responses = [
    get('/conversations?pageSize=25', ctx, 'GET /conversations'),
    get('/contacts?pageSize=25', ctx, 'GET /contacts'),
    get(`/contacts/${pick(ctx.contactIds)}`, ctx, 'GET /contacts/:id'),
    get('/analytics/overview', ctx, 'GET /analytics/overview'),
  ];
  for (const res of responses) {
    check(res, { 'read ok': (r) => r.status === 200 });
  }
}

export function apiSends(ctx) {
  const res = post(
    '/messages',
    { channelId: ctx.channelId, contactId: pick(ctx.contactIds), type: 'TEXT', text: 'Load test message' },
    ctx,
    'POST /messages',
  );
  check(res, { 'send accepted': (r) => r.status === 201 || r.status === 200 });
}

export function inboundWebhooks(ctx) {
  const from = `9198${String(20000000 + Math.floor(Math.random() * 900000)).padStart(8, '0')}`;
  const res = post(`/webhooks/whatsapp/mock/${ctx.channelId}`, { from, text: 'Hi, where is my order?' }, ctx, 'POST /webhooks/mock');
  check(res, { 'webhook accepted': (r) => r.status === 202 });
  sleep(0);
}
