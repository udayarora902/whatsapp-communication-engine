import {
  BusinessHours,
  isValidTimezone,
  isWithinBusinessHours,
  nextOpening,
  parseClock,
  zonedTimeToInstant,
} from './business-hours';

const weekdays = (open: string, close: string) => {
  const interval = [{ open, close }];
  return { mon: interval, tue: interval, wed: interval, thu: interval, fri: interval };
};

const hours = (timezone: string, overrides: Partial<BusinessHours> = {}): BusinessHours => ({
  timezone,
  weekly: weekdays('09:00', '18:00'),
  holidays: [],
  ...overrides,
});

const at = (iso: string) => new Date(iso);

describe('business hours', () => {
  it('parses clock values and validates timezones', () => {
    expect(parseClock('00:00')).toBe(0);
    expect(parseClock('23:59')).toBe(1439);
    expect(parseClock('24:00')).toBe(1440);
    expect(parseClock('24:30')).toBeNull();
    expect(parseClock('9:00')).toBeNull();
    expect(parseClock('12:60')).toBeNull();
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
  });

  it('treats a missing schedule as always open', () => {
    expect(isWithinBusinessHours(null, new Date())).toBe(true);
    expect(nextOpening(null, at('2026-12-02T00:00:00Z'))).toEqual(at('2026-12-02T00:00:00Z'));
  });

  describe('Asia/Kolkata (no DST, +05:30)', () => {
    const kolkata = hours('Asia/Kolkata');

    it('opens and closes on local wall time', () => {
      // Wednesday 2026-12-02 09:00 IST is 03:30 UTC.
      expect(isWithinBusinessHours(kolkata, at('2026-12-02T03:29:00Z'))).toBe(false);
      expect(isWithinBusinessHours(kolkata, at('2026-12-02T03:30:00Z'))).toBe(true);
      expect(isWithinBusinessHours(kolkata, at('2026-12-02T12:29:59Z'))).toBe(true);
      expect(isWithinBusinessHours(kolkata, at('2026-12-02T12:30:00Z'))).toBe(false);
    });

    it('finds the next opening across a weekend', () => {
      // Friday 2026-12-04 19:00 IST, next opening is Monday 09:00 IST.
      expect(nextOpening(kolkata, at('2026-12-04T13:30:00Z'))).toEqual(at('2026-12-07T03:30:00Z'));
      expect(nextOpening(kolkata, at('2026-12-02T05:00:00Z'))).toEqual(at('2026-12-02T05:00:00Z'));
    });

    it('closes on holidays and skips them when searching', () => {
      const withHoliday = hours('Asia/Kolkata', {
        holidays: [{ date: '2026-12-07', name: 'Company day' }],
      });
      expect(isWithinBusinessHours(withHoliday, at('2026-12-07T05:00:00Z'))).toBe(false);
      expect(nextOpening(withHoliday, at('2026-12-04T13:30:00Z'))).toEqual(
        at('2026-12-08T03:30:00Z'),
      );
    });

    it('supports several intervals in one day', () => {
      const split = hours('Asia/Kolkata', {
        weekly: {
          wed: [
            { open: '14:00', close: '18:00' },
            { open: '09:00', close: '12:00' },
          ],
        },
      });
      // 13:00 IST is a lunch break, reopening at 14:00 IST (08:30 UTC).
      expect(isWithinBusinessHours(split, at('2026-12-02T07:30:00Z'))).toBe(false);
      expect(nextOpening(split, at('2026-12-02T07:30:00Z'))).toEqual(at('2026-12-02T08:30:00Z'));
      expect(isWithinBusinessHours(split, at('2026-12-02T04:00:00Z'))).toBe(true);
    });
  });

  describe('overnight intervals', () => {
    const night = hours('Asia/Kolkata', { weekly: { fri: [{ open: '22:00', close: '02:00' }] } });

    it('spans midnight into the next day', () => {
      // Friday 23:00 IST and Saturday 01:30 IST are open, Saturday 02:00 IST is closed.
      expect(isWithinBusinessHours(night, at('2026-12-04T17:30:00Z'))).toBe(true);
      expect(isWithinBusinessHours(night, at('2026-12-04T20:00:00Z'))).toBe(true);
      expect(isWithinBusinessHours(night, at('2026-12-04T20:30:00Z'))).toBe(false);
      expect(isWithinBusinessHours(night, at('2026-12-04T16:00:00Z'))).toBe(false);
    });

    it('keeps the tail of a shift that started before a holiday', () => {
      const holiday = { ...night, holidays: [{ date: '2026-12-05', name: 'Saturday off' }] };
      expect(isWithinBusinessHours(holiday, at('2026-12-04T20:00:00Z'))).toBe(true);
      const fridayOff = { ...night, holidays: [{ date: '2026-12-04', name: 'Friday off' }] };
      expect(isWithinBusinessHours(fridayOff, at('2026-12-04T20:00:00Z'))).toBe(false);
      expect(nextOpening(fridayOff, at('2026-12-04T20:00:00Z'))).toEqual(
        at('2026-12-11T16:30:00Z'),
      );
    });

    it('treats an equal open and close as a full day', () => {
      const allDay = hours('UTC', { weekly: { mon: [{ open: '00:00', close: '00:00' }] } });
      expect(isWithinBusinessHours(allDay, at('2026-12-07T23:59:00Z'))).toBe(true);
      expect(isWithinBusinessHours(allDay, at('2026-12-08T00:00:00Z'))).toBe(false);
      const toMidnight = hours('UTC', { weekly: { mon: [{ open: '00:00', close: '24:00' }] } });
      expect(isWithinBusinessHours(toMidnight, at('2026-12-07T23:59:00Z'))).toBe(true);
    });
  });

  describe('Europe/London (GMT and BST)', () => {
    const london = hours('Europe/London');

    it('follows the local clock in winter and summer', () => {
      expect(isWithinBusinessHours(london, at('2026-01-14T09:00:00Z'))).toBe(true);
      expect(isWithinBusinessHours(london, at('2026-01-14T08:59:00Z'))).toBe(false);
      // In July 09:00 BST is 08:00 UTC.
      expect(isWithinBusinessHours(london, at('2026-07-15T08:00:00Z'))).toBe(true);
      expect(isWithinBusinessHours(london, at('2026-07-15T07:59:00Z'))).toBe(false);
      expect(isWithinBusinessHours(london, at('2026-07-15T17:00:00Z'))).toBe(false);
    });

    it('computes the next opening across the spring change', () => {
      // Clocks go forward on Sunday 2026-03-29; Monday 09:00 BST is 08:00 UTC.
      expect(nextOpening(london, at('2026-03-27T19:00:00Z'))).toEqual(at('2026-03-30T08:00:00Z'));
      // Clocks go back on Sunday 2026-10-25; Monday 09:00 GMT is 09:00 UTC.
      expect(nextOpening(london, at('2026-10-23T18:00:00Z'))).toEqual(at('2026-10-26T09:00:00Z'));
    });
  });

  describe('America/New_York (EST and EDT)', () => {
    const newYork = hours('America/New_York', {
      weekly: {
        sun: [{ open: '02:30', close: '05:00' }],
        mon: [{ open: '09:00', close: '17:00' }],
      },
    });

    it('lands an opening inside the spring gap on the first valid instant', () => {
      // 2026-03-08 02:30 does not exist locally; the first valid instant is 03:30 EDT (07:30 UTC).
      expect(nextOpening(newYork, at('2026-03-08T05:00:00Z'))).toEqual(at('2026-03-08T07:30:00Z'));
      expect(isWithinBusinessHours(newYork, at('2026-03-08T07:45:00Z'))).toBe(true);
    });

    it('uses EST and EDT offsets for the same wall time', () => {
      expect(isWithinBusinessHours(newYork, at('2026-01-12T14:00:00Z'))).toBe(true);
      expect(isWithinBusinessHours(newYork, at('2026-01-12T13:59:00Z'))).toBe(false);
      expect(isWithinBusinessHours(newYork, at('2026-07-13T13:00:00Z'))).toBe(true);
      expect(isWithinBusinessHours(newYork, at('2026-07-13T12:59:00Z'))).toBe(false);
    });

    it('resolves an ambiguous fall back wall time to the earlier instant', () => {
      const instant = zonedTimeToInstant(
        { year: 2026, month: 11, day: 1, minutes: 90 },
        'America/New_York',
      );
      expect(instant).toEqual(at('2026-11-01T05:30:00Z'));
    });
  });

  it('returns null when the schedule never opens', () => {
    expect(nextOpening(hours('UTC', { weekly: {} }), at('2026-12-02T00:00:00Z'))).toBeNull();
  });
});
