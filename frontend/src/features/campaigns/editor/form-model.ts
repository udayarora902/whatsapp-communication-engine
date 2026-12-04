import { z } from 'zod';
import type { Campaign, Template, TemplateVariable } from '../types';

export const VARIANT_KEYS = ['A', 'B', 'C', 'D', 'E'] as const;
export const WINNER_METRICS = [
  ['read_rate', 'Read rate'],
  ['click_rate', 'Click rate'],
  ['reply_rate', 'Reply rate'],
  ['conversion_rate', 'Conversion rate'],
] as const;

const whole = (label: string, min: number, max: number) =>
  z.number({ error: `Enter ${label}` }).int(`Use a whole number for ${label}`).min(min, `${label} must be at least ${min}`).max(max, `${label} can be at most ${max}`);

const variant = z.object({
  key: z.enum(VARIANT_KEYS),
  name: z.string().trim().min(1, 'Name the variant').max(80),
  templateId: z.string(),
  weight: whole('the weight', 1, 100),
});

export const schema = z
  .object({
    name: z.string().trim().min(1, 'Name the campaign').max(120, 'Keep the name under 120 characters'),
    channelId: z.string().min(1, 'Choose the number to send from'),
    audienceType: z.enum(['segment', 'tags', 'contacts']),
    segmentId: z.string(),
    tagIds: z.array(z.string()),
    contactIds: z.array(z.string()).max(5000, 'Pick at most 5000 contacts; use a segment for more'),
    templateId: z.string(),
    mapping: z.array(z.object({ key: z.string(), value: z.string().max(1000) })),
    mediaKey: z.string(),
    abEnabled: z.boolean(),
    variants: z.array(variant),
    testAudiencePercent: whole('the test share', 5, 50),
    winnerMetric: z.enum(['read_rate', 'click_rate', 'reply_rate', 'conversion_rate']),
    decideAfterMinutes: whole('the wait', 15, 2880),
    autoSendWinner: z.boolean(),
    trackLinks: z.boolean(),
    throttlePerSecond: whole('the send rate', 1, 80),
    requiresApproval: z.boolean(),
    scheduledAt: z.string(),
    timezone: z.string().min(1),
  })
  .superRefine((v, ctx) => {
    if (v.audienceType === 'segment' && !v.segmentId) ctx.addIssue({ code: 'custom', path: ['segmentId'], message: 'Choose a segment' });
    if (v.audienceType === 'tags' && v.tagIds.length === 0) ctx.addIssue({ code: 'custom', path: ['tagIds'], message: 'Choose at least one tag' });
    if (v.audienceType === 'contacts' && v.contactIds.length === 0) ctx.addIssue({ code: 'custom', path: ['contactIds'], message: 'Pick at least one contact' });
    v.mapping.forEach((m, i) => {
      if (!m.value.trim()) ctx.addIssue({ code: 'custom', path: ['mapping', i, 'value'], message: 'Choose what fills this variable' });
    });
    if (v.abEnabled) {
      if (v.variants.length < 2) ctx.addIssue({ code: 'custom', path: ['variants'], message: 'An A/B test needs at least two variants' });
      const total = v.variants.reduce((sum, x) => sum + (Number.isFinite(x.weight) ? x.weight : 0), 0);
      if (total !== 100) ctx.addIssue({ code: 'custom', path: ['variants'], message: `Weights must add up to 100. They add up to ${total}.` });
      v.variants.forEach((x, i) => {
        if (!x.templateId) ctx.addIssue({ code: 'custom', path: ['variants', i, 'templateId'], message: 'Choose a template' });
      });
    }
  });

export type Values = z.infer<typeof schema>;

export const DEFAULT_TZ = 'Asia/Kolkata';

export function emptyValues(): Values {
  return {
    name: '',
    channelId: '',
    audienceType: 'segment',
    segmentId: '',
    tagIds: [],
    contactIds: [],
    templateId: '',
    mapping: [],
    mediaKey: '',
    abEnabled: false,
    variants: [
      { key: 'A', name: 'Variant A', templateId: '', weight: 50 },
      { key: 'B', name: 'Variant B', templateId: '', weight: 50 },
    ],
    testAudiencePercent: 20,
    winnerMetric: 'click_rate',
    decideAfterMinutes: 240,
    autoSendWinner: true,
    trackLinks: true,
    throttlePerSecond: 20,
    requiresApproval: false,
    scheduledAt: '',
    timezone: DEFAULT_TZ,
  };
}

// Mapping key for a template placeholder, as campaign-rendering.ts reads it on the server.
export function variableKey(v: TemplateVariable): string | null {
  if (v.component === 'body') return v.name;
  if (v.component === 'header') return `header.${v.name}`;
  if (v.component === 'button') return `button.${v.index ?? 0}.${v.name}`;
  return null;
}

export function mappingFor(template: Template | undefined, current: Record<string, string>): Values['mapping'] {
  if (!template) return [];
  const keys = (template.variables ?? []).map(variableKey).filter((k): k is string => k !== null);
  return [...new Set(keys)].map((key) => ({ key, value: current[key] ?? '' }));
}

function offsetMs(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

// A wall clock time in the chosen timezone, converted to an instant. The offset is re-read at the
// result so times next to a daylight saving change land on the right side of it.
export function zonedToUtc(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const first = guess - offsetMs(guess, timeZone);
  return new Date(guess - offsetMs(first, timeZone)).toISOString();
}

export function isPast(iso: string | null): boolean {
  return !!iso && new Date(iso).getTime() <= Date.now();
}

export function utcToZoned(iso: string, timeZone: string): string {
  const instant = new Date(iso).getTime();
  return new Date(instant + offsetMs(instant, timeZone)).toISOString().slice(0, 16);
}

export function fromCampaign(c: Campaign): Values {
  const base = emptyValues();
  const a = c.audience ?? {};
  const tz = c.timezone || DEFAULT_TZ;
  const ab = c.abTest?.enabled ? c.abTest : null;
  const variants = (c.campaignVariants ?? []).map((v) => ({ key: v.key as Values['variants'][number]['key'], name: v.name, templateId: v.templateId ?? '', weight: v.weight }));
  return {
    ...base,
    name: c.name,
    channelId: c.channelId,
    audienceType: a.segmentId ? 'segment' : a.tagIds?.length ? 'tags' : a.contactIds?.length ? 'contacts' : 'segment',
    segmentId: a.segmentId ?? '',
    tagIds: a.tagIds ?? [],
    contactIds: a.contactIds ?? [],
    templateId: c.templateId ?? '',
    mapping: Object.entries(c.variableMapping ?? {}).map(([key, value]) => ({ key, value })),
    mediaKey: c.mediaKey ?? '',
    abEnabled: !!ab,
    variants: ab && variants.length >= 2 ? variants : base.variants,
    testAudiencePercent: ab?.testAudiencePercent ?? base.testAudiencePercent,
    winnerMetric: (ab?.winnerMetric as Values['winnerMetric']) ?? base.winnerMetric,
    decideAfterMinutes: ab?.decideAfterMinutes ?? base.decideAfterMinutes,
    autoSendWinner: ab?.autoSendWinner ?? true,
    trackLinks: c.trackLinks,
    throttlePerSecond: c.throttlePerSecond,
    requiresApproval: c.requiresApproval,
    scheduledAt: c.scheduledAt ? utcToZoned(c.scheduledAt, tz) : '',
    timezone: tz,
  };
}

export function toPayload(v: Values) {
  const audience =
    v.audienceType === 'segment' ? { segmentId: v.segmentId } : v.audienceType === 'tags' ? { tagIds: v.tagIds } : { contactIds: v.contactIds };
  return {
    name: v.name.trim(),
    channelId: v.channelId,
    templateId: v.templateId || undefined,
    audience,
    variableMapping: Object.fromEntries(v.mapping.filter((m) => m.value.trim()).map((m) => [m.key, m.value])),
    mediaKey: v.mediaKey || undefined,
    scheduledAt: v.scheduledAt ? (zonedToUtc(v.scheduledAt, v.timezone) ?? undefined) : undefined,
    timezone: v.timezone,
    throttlePerSecond: v.throttlePerSecond,
    requiresApproval: v.requiresApproval,
    trackLinks: v.trackLinks,
    abTest: v.abEnabled
      ? {
          enabled: true,
          variants: v.variants.map((x) => ({ key: x.key, name: x.name.trim(), templateId: x.templateId || undefined, weight: x.weight })),
          testAudiencePercent: v.testAudiencePercent,
          winnerMetric: v.winnerMetric,
          decideAfterMinutes: v.decideAfterMinutes,
          autoSendWinner: v.autoSendWinner,
        }
      : { enabled: false },
  };
}
