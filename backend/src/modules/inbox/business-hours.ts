export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface BusinessInterval {
  open: string;
  close: string;
}

export interface BusinessHoliday {
  date: string;
  name: string;
}

export interface BusinessHours {
  timezone: string;
  weekly: Partial<Record<Weekday, BusinessInterval[]>>;
  holidays: BusinessHoliday[];
}

interface LocalDate {
  year: number;
  month: number;
  day: number;
}

interface LocalTime extends LocalDate {
  minutes: number;
}

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;
// Holidays can close long stretches, so the search for the next opening looks a little over a
// year ahead before giving up.
const SEARCH_DAYS = 370;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    formatterFor(timezone);
    return true;
  } catch {
    return false;
  }
}

export function parseClock(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) {
    return null;
  }
  return hours * 60 + minutes;
}

function wallClock(instant: Date, timezone: string): LocalTime & { seconds: number } {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timezone).formatToParts(instant)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    minutes: parts.hour * 60 + parts.minute,
    seconds: parts.second,
  };
}

// Offset of the zone from UTC at the given instant, in milliseconds.
function offsetAt(instant: Date, timezone: string): number {
  const local = wallClock(instant, timezone);
  const asUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    Math.floor(local.minutes / 60),
    local.minutes % 60,
    local.seconds,
  );
  return asUtc - (instant.getTime() - instant.getUTCMilliseconds());
}

// Converts a local wall time to an instant. The offset is resolved twice so the result is right on
// both sides of a DST change; a wall time that does not exist (spring forward gap) lands on the
// first valid instant after the gap.
export function zonedTimeToInstant(local: LocalTime, timezone: string): Date {
  const guess = Date.UTC(local.year, local.month - 1, local.day) + local.minutes * MINUTE_MS;
  const first = guess - offsetAt(new Date(guess), timezone);
  const second = guess - offsetAt(new Date(first), timezone);
  return new Date(Math.max(first, second));
}

function addDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function weekdayOf(date: LocalDate): Weekday {
  return WEEKDAYS[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()];
}

function isoDate(date: LocalDate): string {
  const mm = String(date.month).padStart(2, '0');
  const dd = String(date.day).padStart(2, '0');
  return `${date.year}-${mm}-${dd}`;
}

interface Span {
  start: number;
  end: number;
}

// Intervals of one weekday in minutes from that day's midnight. A close at or before the open is
// an overnight interval that ends on the next day, so its end exceeds one day.
function spansFor(hours: BusinessHours, date: LocalDate): Span[] {
  const holidays = new Set(hours.holidays.map((h) => h.date));
  if (holidays.has(isoDate(date))) {
    return [];
  }
  const spans: Span[] = [];
  for (const interval of hours.weekly[weekdayOf(date)] ?? []) {
    const start = parseClock(interval.open);
    const close = parseClock(interval.close);
    if (start === null || close === null || start >= DAY_MINUTES) {
      continue;
    }
    spans.push({ start, end: close > start ? close : close + DAY_MINUTES });
  }
  return spans.sort((a, b) => a.start - b.start);
}

// A holiday closes the intervals that start on that date. The tail of an overnight shift that began
// the evening before still counts, because it belongs to the previous day's schedule.
export function isWithinBusinessHours(hours: BusinessHours | null, instant: Date): boolean {
  if (!hours) {
    return true;
  }
  const local = wallClock(instant, hours.timezone);
  const today = spansFor(hours, local);
  if (today.some((s) => local.minutes >= s.start && local.minutes < s.end)) {
    return true;
  }
  const yesterday = spansFor(hours, addDays(local, -1));
  const sinceYesterday = local.minutes + DAY_MINUTES;
  return yesterday.some((s) => sinceYesterday >= s.start && sinceYesterday < s.end);
}

// Returns the instant itself while open, otherwise the start of the next interval, or null when the
// schedule never opens within the search horizon.
export function nextOpening(hours: BusinessHours | null, instant: Date): Date | null {
  if (!hours || isWithinBusinessHours(hours, instant)) {
    return instant;
  }
  const local = wallClock(instant, hours.timezone);
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const date = addDays(local, offset);
    for (const span of spansFor(hours, date)) {
      const start = zonedTimeToInstant({ ...date, minutes: span.start }, hours.timezone);
      if (start.getTime() > instant.getTime()) {
        return start;
      }
    }
  }
  return null;
}
