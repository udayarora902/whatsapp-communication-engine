const DAY_MS = 86_400_000;

export interface ProrationInput {
  oldAmountMinor: number;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
}

export interface ProrationCredit {
  unusedDays: number;
  totalDays: number;
  creditMinor: number;
}

// Credits the unused whole days of the current paid period. Partial days count as used and the
// credit is rounded down, so the platform never refunds more than the customer paid.
export function computeProrationCredit(input: ProrationInput): ProrationCredit {
  const totalDays = Math.max(
    1,
    Math.round((input.periodEnd.getTime() - input.periodStart.getTime()) / DAY_MS),
  );
  const remaining = Math.floor((input.periodEnd.getTime() - input.now.getTime()) / DAY_MS);
  const unusedDays = Math.min(totalDays, Math.max(0, remaining));
  const creditMinor =
    input.oldAmountMinor > 0 ? Math.floor((input.oldAmountMinor * unusedDays) / totalDays) : 0;
  return { unusedDays, totalDays, creditMinor };
}
