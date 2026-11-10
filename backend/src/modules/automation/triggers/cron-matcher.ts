export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  // Standard cron matches on day of month OR day of week when both fields are restricted.
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

interface FieldSpec {
  min: number;
  max: number;
}

const FIELDS: FieldSpec[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 7 },
];

const MONTH_NAMES = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function parseNumber(token: string, fieldIndex: number): number | null {
  const lower = token.toLowerCase();
  if (fieldIndex === 3) {
    const month = MONTH_NAMES.indexOf(lower);
    if (month >= 0) return month + 1;
  }
  if (fieldIndex === 4) {
    const day = DAY_NAMES.indexOf(lower);
    if (day >= 0) return day;
  }
  if (!/^\d+$/.test(token)) {
    return null;
  }
  return Number(token);
}

// Parses one field such as "*/15", "1-5", "1,15,30" or "mon-fri/2" into the set of matching values.
function parseField(field: string, index: number): Set<number> | null {
  const spec = FIELDS[index];
  const values = new Set<number>();
  for (const part of field.split(',')) {
    if (part.length === 0) {
      return null;
    }
    const [rangePart, stepPart] = part.split('/');
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        return null;
      }
      step = Number(stepPart);
    }
    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = spec.min;
      end = spec.max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-');
      const from = parseNumber(a, index);
      const to = parseNumber(b, index);
      if (from === null || to === null || from > to) {
        return null;
      }
      start = from;
      end = to;
    } else {
      const single = parseNumber(rangePart, index);
      if (single === null) {
        return null;
      }
      start = single;
      end = stepPart !== undefined ? spec.max : single;
    }
    if (start < spec.min || end > spec.max) {
      return null;
    }
    for (let v = start; v <= end; v += step) {
      values.add(index === 4 && v === 7 ? 0 : v);
    }
  }
  return values;
}

export function parseCronExpression(expression: string): CronSchedule | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return null;
  }
  const parsed = fields.map((field, index) => parseField(field, index));
  if (parsed.some((set) => set === null)) {
    return null;
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = parsed as Set<number>[];
  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    dayOfMonthRestricted: fields[2] !== '*',
    dayOfWeekRestricted: fields[4] !== '*',
  };
}

export interface LocalTimeParts {
  minute: number;
  hour: number;
  day: number;
  month: number;
  weekday: number;
}

// Breaks an instant into wall clock parts for a timezone without any date library.
export function toLocalParts(date: Date, timezone: string): LocalTimeParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    minute: '2-digit',
    hour: '2-digit',
    day: '2-digit',
    month: '2-digit',
    weekday: 'short',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    minute: Number(parts.minute),
    hour: Number(parts.hour) % 24,
    day: Number(parts.day),
    month: Number(parts.month),
    weekday: DAY_NAMES.indexOf(String(parts.weekday).toLowerCase().slice(0, 3)),
  };
}

export function scheduleMatches(schedule: CronSchedule, parts: LocalTimeParts): boolean {
  if (
    !schedule.minutes.has(parts.minute) ||
    !schedule.hours.has(parts.hour) ||
    !schedule.months.has(parts.month)
  ) {
    return false;
  }
  const domMatch = schedule.daysOfMonth.has(parts.day);
  const dowMatch = schedule.daysOfWeek.has(parts.weekday);
  if (schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

export function cronMatches(expression: string, date: Date, timezone = 'UTC'): boolean {
  const schedule = parseCronExpression(expression);
  if (!schedule) {
    return false;
  }
  let parts: LocalTimeParts;
  try {
    parts = toLocalParts(date, timezone);
  } catch {
    parts = toLocalParts(date, 'UTC');
  }
  return scheduleMatches(schedule, parts);
}

// Truncates an instant to the minute so schedulers and dedupe keys agree on the same bucket.
export function minuteKey(date: Date): string {
  const truncated = new Date(date.getTime());
  truncated.setUTCSeconds(0, 0);
  return truncated.toISOString();
}
