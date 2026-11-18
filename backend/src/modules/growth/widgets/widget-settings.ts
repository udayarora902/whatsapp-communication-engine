export type WidgetPosition = 'left' | 'right';
export type OptInField = 'name' | 'email';

export const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export interface WidgetOptInForm {
  enabled: boolean;
  fields: OptInField[];
  consentText: string;
}

export interface WidgetSettings {
  position: WidgetPosition;
  brandColor: string;
  greetingText: string;
  prefilledText: string;
  ctaLabel: string;
  showOnMobile: boolean;
  showOnDesktop: boolean;
  delaySeconds: number;
  optInForm: WidgetOptInForm;
  tagNames: string[];
}

// The browser only ever sees this shape: no ids, no tags, no tenant information.
export interface PublicWidgetConfig {
  position: WidgetPosition;
  brandColor: string;
  greetingText: string;
  ctaLabel: string;
  showOnMobile: boolean;
  showOnDesktop: boolean;
  delaySeconds: number;
  optInForm: WidgetOptInForm;
  waUrl: string;
  optInUrl: string | null;
}

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  position: 'right',
  brandColor: '#25D366',
  greetingText: 'Hi there! How can we help you?',
  prefilledText: '',
  ctaLabel: 'Chat on WhatsApp',
  showOnMobile: true,
  showOnDesktop: true,
  delaySeconds: 0,
  optInForm: {
    enabled: false,
    fields: [],
    consentText: 'I agree to receive messages from this business on WhatsApp.',
  },
  tagNames: [],
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown, fallback: string, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

// Stored settings are JSON, so every field is re-validated when read instead of trusting the row.
export function resolveWidgetSettings(stored: unknown, patch: unknown = {}): WidgetSettings {
  const base = asRecord(stored);
  const next = { ...base, ...asRecord(patch) };
  const form = { ...asRecord(base.optInForm), ...asRecord(asRecord(patch).optInForm) };
  const d = DEFAULT_WIDGET_SETTINGS;
  const color = typeof next.brandColor === 'string' && HEX_COLOR_PATTERN.test(next.brandColor);
  const delay = Number(next.delaySeconds);
  const fields = Array.isArray(form.fields) ? form.fields : d.optInForm.fields;
  return {
    position: next.position === 'left' ? 'left' : 'right',
    brandColor: color ? (next.brandColor as string) : d.brandColor,
    greetingText: str(next.greetingText, d.greetingText, 500),
    prefilledText: str(next.prefilledText, d.prefilledText, 500),
    ctaLabel: str(next.ctaLabel, d.ctaLabel, 40),
    showOnMobile: bool(next.showOnMobile, d.showOnMobile),
    showOnDesktop: bool(next.showOnDesktop, d.showOnDesktop),
    delaySeconds: Number.isFinite(delay) ? Math.min(120, Math.max(0, Math.floor(delay))) : 0,
    optInForm: {
      enabled: bool(form.enabled, d.optInForm.enabled),
      fields: fields.filter((f): f is OptInField => f === 'name' || f === 'email'),
      consentText: str(form.consentText, d.optInForm.consentText, 1000),
    },
    tagNames: Array.isArray(next.tagNames)
      ? next.tagNames.filter((t): t is string => typeof t === 'string').slice(0, 20)
      : [],
  };
}

export function toPublicConfig(
  settings: WidgetSettings,
  waUrl: string,
  optInUrl: string,
): PublicWidgetConfig {
  return {
    position: settings.position,
    brandColor: settings.brandColor,
    greetingText: settings.greetingText,
    ctaLabel: settings.ctaLabel,
    showOnMobile: settings.showOnMobile,
    showOnDesktop: settings.showOnDesktop,
    delaySeconds: settings.delaySeconds,
    optInForm: settings.optInForm,
    waUrl,
    optInUrl: settings.optInForm.enabled ? optInUrl : null,
  };
}
