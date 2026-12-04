import { z } from 'zod';

// Meta limits mirrored from the API validator so mistakes surface before a submission is rejected.
export const LIMITS = { headerText: 60, body: 1024, footer: 60, buttonText: 25, buttons: 10, urlButtons: 2, phoneButtons: 1, copyCode: 15, cards: 10, cardBody: 160, cardButtons: 2 } as const;

export const CATEGORIES = ['MARKETING', 'UTILITY', 'AUTHENTICATION'] as const;
export const LANGUAGES: Array<[string, string]> = [
  ['en_US', 'English (US)'], ['en_GB', 'English (UK)'], ['en', 'English'], ['hi', 'Hindi'], ['mr', 'Marathi'], ['ta', 'Tamil'],
  ['te', 'Telugu'], ['bn', 'Bengali'], ['gu', 'Gujarati'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['pa', 'Punjabi'],
];
export const HEADER_TYPES = ['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'] as const;
export const BUTTON_TYPES = ['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'COPY_CODE', 'FLOW', 'CATALOG'] as const;
export type ButtonType = (typeof BUTTON_TYPES)[number];
export const BUTTON_LABEL: Record<ButtonType, string> = {
  QUICK_REPLY: 'Quick reply', URL: 'Visit website', PHONE_NUMBER: 'Call phone number', COPY_CODE: 'Copy offer code', FLOW: 'Open flow', CATALOG: 'View catalog',
};
const SINGLE: ButtonType[] = ['COPY_CODE', 'FLOW', 'CATALOG'];

const button = z.object({
  type: z.enum(BUTTON_TYPES),
  text: z.string(),
  url: z.string(),
  urlSample: z.string(),
  phone: z.string(),
  code: z.string(),
  flowId: z.string(),
});
export type ButtonValues = z.infer<typeof button>;
export const emptyButton = (type: ButtonType): ButtonValues => ({ type, text: '', url: '', urlSample: '', phone: '', code: '', flowId: '' });

const card = z.object({
  format: z.enum(['IMAGE', 'VIDEO']),
  mediaHandle: z.string(),
  body: z.string(),
  buttons: z.array(button),
});
export type CardValues = z.infer<typeof card>;

export function variablesIn(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

function checkVars(text: string, path: string[], ctx: z.RefinementCtx) {
  const vars = variablesIn(text);
  if (vars.some((v, i) => v !== i + 1)) {
    ctx.addIssue({ code: 'custom', path, message: 'Number variables in order starting at {{1}}, with no gaps' });
  }
}

function checkButton(b: ButtonValues, path: (string | number)[], ctx: z.RefinementCtx) {
  const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [...path, field], message });
  if (b.type !== 'COPY_CODE') {
    if (!b.text.trim()) issue('text', 'Enter the button text');
    else if (b.text.length > LIMITS.buttonText) issue('text', `Button text is at most ${LIMITS.buttonText} characters`);
  }
  if (b.type === 'URL') {
    if (!/^https?:\/\/\S+$/.test(b.url)) issue('url', 'Enter a full URL starting with https://');
    if (b.url.includes('{{1}}') && !b.urlSample.trim()) issue('urlSample', 'Add an example value for {{1}}');
  }
  if (b.type === 'PHONE_NUMBER' && !/^\+\d{6,20}$/.test(b.phone.replace(/[\s-]/g, ''))) issue('phone', 'Use international format, such as +919876543210');
  if (b.type === 'COPY_CODE' && (!b.code.trim() || b.code.length > LIMITS.copyCode)) issue('code', `Enter an example code of at most ${LIMITS.copyCode} characters`);
  if (b.type === 'FLOW' && !b.flowId.trim()) issue('flowId', 'Choose a published flow');
}

export const templateSchema = z
  .object({
    channelId: z.string().min(1, 'Choose the number this template belongs to'),
    name: z.string().regex(/^[a-z0-9_]{1,512}$/, 'Use lowercase letters, digits and underscores only'),
    language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Choose a language'),
    category: z.enum(CATEGORIES),
    headerType: z.enum(HEADER_TYPES),
    headerText: z.string().max(LIMITS.headerText, `Header text is at most ${LIMITS.headerText} characters`),
    headerSample: z.string(),
    headerMedia: z.string(),
    body: z.string().trim().min(1, 'Write the message body').max(LIMITS.body, `Body is at most ${LIMITS.body} characters`),
    samples: z.array(z.string()),
    footer: z.string().max(LIMITS.footer, `Footer is at most ${LIMITS.footer} characters`),
    buttons: z.array(button).max(LIMITS.buttons, `At most ${LIMITS.buttons} buttons`),
    carousel: z.boolean(),
    cards: z.array(card),
  })
  .superRefine((v, ctx) => {
    checkVars(v.body, ['body'], ctx);
    variablesIn(v.body).forEach((n) => {
      if (!v.samples[n - 1]?.trim()) ctx.addIssue({ code: 'custom', path: ['samples', n - 1], message: `Add an example for {{${n}}}` });
    });
    if (v.headerType === 'TEXT') {
      if (!v.headerText.trim()) ctx.addIssue({ code: 'custom', path: ['headerText'], message: 'Enter the header text' });
      const hv = variablesIn(v.headerText);
      if (hv.length > 1 || (hv.length === 1 && hv[0] !== 1)) ctx.addIssue({ code: 'custom', path: ['headerText'], message: 'A text header can use only {{1}}' });
      if (hv.length === 1 && !v.headerSample.trim()) ctx.addIssue({ code: 'custom', path: ['headerSample'], message: 'Add an example for the header variable' });
    }
    if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(v.headerType) && !/^https?:\/\/\S+$/.test(v.headerMedia)) {
      ctx.addIssue({ code: 'custom', path: ['headerMedia'], message: 'Paste a public sample media URL or an uploaded media handle URL' });
    }
    const count = (t: ButtonType) => v.buttons.filter((b) => b.type === t).length;
    if (count('URL') > LIMITS.urlButtons) ctx.addIssue({ code: 'custom', path: ['buttons'], message: `At most ${LIMITS.urlButtons} website buttons` });
    if (count('PHONE_NUMBER') > LIMITS.phoneButtons) ctx.addIssue({ code: 'custom', path: ['buttons'], message: 'At most one phone button' });
    SINGLE.forEach((t) => count(t) > 1 && ctx.addIssue({ code: 'custom', path: ['buttons'], message: `At most one ${BUTTON_LABEL[t].toLowerCase()} button` }));
    v.buttons.forEach((b, i) => checkButton(b, ['buttons', i], ctx));
    if (v.carousel) {
      if (v.cards.length === 0 || v.cards.length > LIMITS.cards) ctx.addIssue({ code: 'custom', path: ['cards'], message: `A carousel has 1 to ${LIMITS.cards} cards` });
      const signature = (c: CardValues) => `${c.format}|${c.buttons.map((b) => b.type).join(',')}`;
      v.cards.forEach((c, i) => {
        if (!/^https?:\/\/\S+$/.test(c.mediaHandle)) ctx.addIssue({ code: 'custom', path: ['cards', i, 'mediaHandle'], message: 'Paste a sample media URL' });
        if (!c.body.trim() || c.body.length > LIMITS.cardBody) ctx.addIssue({ code: 'custom', path: ['cards', i, 'body'], message: `Card text is 1 to ${LIMITS.cardBody} characters` });
        if (c.buttons.length < 1 || c.buttons.length > LIMITS.cardButtons) ctx.addIssue({ code: 'custom', path: ['cards', i, 'buttons'], message: 'Each card has one or two buttons' });
        c.buttons.forEach((b, j) => checkButton(b, ['cards', i, 'buttons', j], ctx));
        const first = v.cards[0];
        if (i > 0 && first && signature(c) !== signature(first)) ctx.addIssue({ code: 'custom', path: ['cards', i, 'buttons'], message: 'Every card needs the same media type and buttons as card 1' });
      });
    }
  });

export type TemplateValues = z.infer<typeof templateSchema>;

export const defaultTemplate: TemplateValues = {
  channelId: '', name: '', language: 'en_US', category: 'MARKETING', headerType: 'NONE', headerText: '', headerSample: '', headerMedia: '',
  body: '', samples: [], footer: '', buttons: [], carousel: false, cards: [],
};

type Json = Record<string, unknown>;

function buttonComponent(b: ButtonValues): Json {
  switch (b.type) {
    case 'URL':
      return { type: 'URL', text: b.text, url: b.url, ...(b.url.includes('{{1}}') ? { example: [b.urlSample] } : {}) };
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone.replace(/[\s-]/g, '') };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', example: b.code };
    case 'FLOW':
      return { type: 'FLOW', text: b.text, flow_id: b.flowId, flow_action: 'navigate' };
    default:
      return { type: b.type, text: b.text };
  }
}

// Converts the form into Meta component JSON, the exact shape the API stores and submits.
export function toComponents(v: TemplateValues): Json[] {
  const out: Json[] = [];
  const samples = variablesIn(v.body).map((n) => v.samples[n - 1] ?? '');
  if (!v.carousel && v.headerType === 'TEXT') {
    out.push({ type: 'HEADER', format: 'TEXT', text: v.headerText, ...(variablesIn(v.headerText).length ? { example: { header_text: [v.headerSample] } } : {}) });
  } else if (!v.carousel && v.headerType !== 'NONE') {
    out.push({ type: 'HEADER', format: v.headerType, example: { header_handle: [v.headerMedia] } });
  }
  out.push({ type: 'BODY', text: v.body, ...(samples.length ? { example: { body_text: [samples] } } : {}) });
  if (v.carousel) {
    out.push({
      type: 'CAROUSEL',
      cards: v.cards.map((c) => ({
        components: [
          { type: 'HEADER', format: c.format, example: { header_handle: [c.mediaHandle] } },
          { type: 'BODY', text: c.body },
          { type: 'BUTTONS', buttons: c.buttons.map(buttonComponent) },
        ],
      })),
    });
    return out;
  }
  if (v.footer.trim()) out.push({ type: 'FOOTER', text: v.footer });
  if (v.buttons.length) out.push({ type: 'BUTTONS', buttons: v.buttons.map(buttonComponent) });
  return out;
}

export function fillSamples(text: string, samples: string[]): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => samples[Number(n) - 1]?.trim() || whole);
}
