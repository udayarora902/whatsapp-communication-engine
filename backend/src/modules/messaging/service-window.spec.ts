import { isWithinServiceWindow, SERVICE_WINDOW_MS, serviceWindowClosesAt } from './service-window';

describe('isWithinServiceWindow', () => {
  const now = new Date('2026-01-10T12:00:00Z');
  const at = (offsetMs: number) => ({ lastInboundAt: new Date(now.getTime() + offsetMs) });

  it('is closed when the customer never wrote', () => {
    expect(isWithinServiceWindow({ lastInboundAt: null }, now)).toBe(false);
    expect(isWithinServiceWindow({ lastInboundAt: undefined }, now)).toBe(false);
  });

  it('is open within 24 hours of the last inbound message', () => {
    expect(isWithinServiceWindow({ lastInboundAt: new Date('2026-01-10T11:00:00Z') }, now)).toBe(
      true,
    );
    expect(isWithinServiceWindow({ lastInboundAt: '2026-01-09T12:00:01Z' }, now)).toBe(true);
    expect(isWithinServiceWindow(at(-60_000), now)).toBe(true);
    expect(isWithinServiceWindow(at(-SERVICE_WINDOW_MS + 1000), now)).toBe(true);
  });

  it('closes exactly at 24 hours and stays closed afterwards', () => {
    expect(isWithinServiceWindow({ lastInboundAt: new Date('2026-01-09T12:00:00Z') }, now)).toBe(
      false,
    );
    expect(isWithinServiceWindow({ lastInboundAt: new Date('2026-01-08T12:00:00Z') }, now)).toBe(
      false,
    );
    expect(isWithinServiceWindow(at(-2 * SERVICE_WINDOW_MS), now)).toBe(false);
  });

  it('tolerates small clock skew but treats far future timestamps and garbage as closed', () => {
    expect(isWithinServiceWindow(at(5000), now)).toBe(true);
    expect(isWithinServiceWindow({ lastInboundAt: new Date('2026-01-11T12:00:00Z') }, now)).toBe(
      false,
    );
    expect(isWithinServiceWindow({ lastInboundAt: 'not a date' }, now)).toBe(false);
  });

  it('accepts ISO strings and computes the close time', () => {
    expect(isWithinServiceWindow({ lastInboundAt: now.toISOString() }, now)).toBe(true);
    expect(serviceWindowClosesAt({ lastInboundAt: new Date('2026-01-09T12:00:00Z') })).toEqual(
      new Date('2026-01-10T12:00:00Z'),
    );
    expect(serviceWindowClosesAt({ lastInboundAt: now })?.getTime()).toBe(
      now.getTime() + SERVICE_WINDOW_MS,
    );
    expect(serviceWindowClosesAt({ lastInboundAt: null })).toBeNull();
  });
});
