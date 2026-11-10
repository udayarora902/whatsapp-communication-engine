import { CircuitBreaker } from '../http/circuit-breaker';
import { routeTemplate } from './http-metrics.interceptor';
import { isMetricsRequestAuthorized } from './metrics-auth';
import {
  counter,
  ensureDefaultMetrics,
  httpRequestHistogram,
  METRIC_NAMES,
  metricsRegistry,
  recordHttpClientRequest,
  renderMetrics,
} from './metrics.registry';
import { MetricsService } from './metrics.service';

describe('metrics registry', () => {
  it('returns the same metric instance when created twice', () => {
    const first = counter('whatsapp_communication_engine_test_total', 'test counter', ['kind']);
    const second = counter('whatsapp_communication_engine_test_total', 'test counter', ['kind']);
    expect(second).toBe(first);
    expect(httpRequestHistogram()).toBe(httpRequestHistogram());
  });

  it('can start default metrics more than once without throwing', () => {
    expect(() => {
      ensureDefaultMetrics();
      ensureDefaultMetrics();
    }).not.toThrow();
    expect(
      metricsRegistry.getSingleMetric('whatsapp_communication_engine_process_cpu_user_seconds_total'),
    ).toBeDefined();
  });

  it('survives two MetricsService instances, as in parallel Nest apps', async () => {
    const a = new MetricsService();
    const b = new MetricsService();
    a.incrementDomainEvent('contact.erased');
    b.incrementDomainEvent('contact.erased');
    const text = await renderMetrics();
    expect(text).toContain(
      `${METRIC_NAMES.DOMAIN_EVENTS}{event="contact.erased",outcome="success"} 2`,
    );
  });

  it('labels tenant targets generically and provider targets by host', async () => {
    recordHttpClientRequest({
      method: 'POST',
      url: 'https://customer-hook.example/x',
      tenantTarget: true,
      status: 200,
      durationMs: 12,
    });
    recordHttpClientRequest({
      method: 'GET',
      url: 'https://graph.facebook.com/v21.0/me',
      tenantTarget: false,
      durationMs: 30,
    });
    const text = await renderMetrics();
    expect(text).toContain('target="tenant",outcome="2xx"');
    expect(text).toContain('target="graph.facebook.com",outcome="error"');
    expect(text).not.toContain('customer-hook.example');
  });

  it('publishes circuit breaker state transitions', async () => {
    const breaker = new CircuitBreaker('meta-graph', {
      failureThreshold: 1,
      resetTimeoutMs: 60000,
    });
    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow();
    const text = await renderMetrics();
    expect(text).toContain(`${METRIC_NAMES.CIRCUIT_STATE}{breaker="meta-graph"} 2`);
  });
});

describe('routeTemplate', () => {
  it('uses the matched route template rather than the raw url', () => {
    expect(routeTemplate({ baseUrl: '', route: { path: '/api/v1/contacts/:id' } } as never)).toBe(
      '/api/v1/contacts/:id',
    );
    expect(routeTemplate({ baseUrl: '', route: undefined } as never)).toBe('unmatched');
  });
});

describe('isMetricsRequestAuthorized', () => {
  it('allows everything when no token is configured', () => {
    expect(isMetricsRequestAuthorized(undefined, undefined)).toBe(true);
  });

  it('requires the exact bearer token when configured', () => {
    expect(isMetricsRequestAuthorized('Bearer s3cret', 's3cret')).toBe(true);
    expect(isMetricsRequestAuthorized('Bearer wrong', 's3cret')).toBe(false);
    expect(isMetricsRequestAuthorized(undefined, 's3cret')).toBe(false);
  });
});
