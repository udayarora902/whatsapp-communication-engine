export const DEFAULT_CLICK_WINDOW_DAYS = 7;
export const MAX_CLICK_WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;

export type AttributionModel = 'last_click';

export interface AttributionSettings {
  clickWindowDays: number;
  model: AttributionModel;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Reads settings.attribution from the organization JSON. Unknown models fall back to last click,
// the only model implemented today, so a typo never disables attribution.
export function readAttributionSettings(settings: unknown): AttributionSettings {
  const attribution = asRecord(asRecord(settings).attribution);
  const raw = Number(attribution.clickWindowDays);
  const clickWindowDays =
    Number.isFinite(raw) && raw > 0
      ? Math.min(Math.floor(raw), MAX_CLICK_WINDOW_DAYS) || 1
      : DEFAULT_CLICK_WINDOW_DAYS;
  return { clickWindowDays, model: 'last_click' };
}

export const DEFAULT_AD_WINDOW_DAYS = 7;

// settings.attribution.adWindowDays bounds how old a Click to WhatsApp conversation may be when an
// order arrives. It is separate from the click window because ad and link journeys differ in length.
export function readAdWindowDays(settings: unknown): number {
  const raw = Number(asRecord(asRecord(settings).attribution).adWindowDays);
  return Number.isFinite(raw) && raw > 0
    ? Math.min(Math.floor(raw), MAX_CLICK_WINDOW_DAYS) || 1
    : DEFAULT_AD_WINDOW_DAYS;
}

export function attributionWindow(orderAt: Date, days: number): { from: Date; to: Date } {
  return { from: new Date(orderAt.getTime() - days * DAY_MS), to: orderAt };
}

export interface ClickCandidate {
  campaignId: string | null;
  clickedAt: Date;
  isBot: boolean;
}

// Last click wins among human clicks that carry a campaign and fall inside the window.
export function pickLastClick<T extends ClickCandidate>(
  clicks: T[],
  orderAt: Date,
  days: number,
): T | null {
  const { from, to } = attributionWindow(orderAt, days);
  let best: T | null = null;
  for (const click of clicks) {
    if (click.isBot || !click.campaignId || click.clickedAt < from || click.clickedAt > to) {
      continue;
    }
    if (!best || click.clickedAt > best.clickedAt) {
      best = click;
    }
  }
  return best;
}

// Order amounts arrive in major units as numbers or strings. Revenue is stored as an integer
// number of hundredths of the order currency.
export function toMinorUnits(amount: unknown): number | null {
  const value = typeof amount === 'string' ? Number(amount.replace(/[^0-9.-]/g, '')) : amount;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const minor = Math.round(value * 100);
  return minor > 0 && minor <= 2_147_483_647 ? minor : null;
}
