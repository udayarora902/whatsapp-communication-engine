// Computes the next instant at which the wall clock in the given timezone reads HH:mm. Works by
// measuring the zone offset through Intl rather than depending on a date library, and iterates
// once more so a DST transition between now and the target does not shift the result.
export function nextTimeOfDay(now: Date, time: string, timezone: string): Date {
  const [hoursText, minutesText] = time.split(':');
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  const zone = isValidTimezone(timezone) ? timezone : 'UTC';
  let candidate = candidateFor(now, hours, minutes, zone);
  if (candidate.getTime() <= now.getTime()) {
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
    candidate = candidateFor(tomorrow, hours, minutes, zone);
  }
  return candidate;
}

function candidateFor(reference: Date, hours: number, minutes: number, zone: string): Date {
  const parts = datePartsIn(reference, zone);
  const naiveUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hours, minutes, 0, 0);
  const firstGuess = new Date(naiveUtc - offsetMinutes(new Date(naiveUtc), zone) * 60000);
  // Re-apply the offset measured at the guess itself to settle on the correct side of a DST change.
  return new Date(naiveUtc - offsetMinutes(firstGuess, zone) * 60000);
}

function datePartsIn(date: Date, zone: string): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

// Offset of the zone from UTC in minutes at the given instant (positive east of Greenwich).
export function offsetMinutes(date: Date, zone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

export function isValidTimezone(zone: string | undefined): zone is string {
  if (!zone) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
