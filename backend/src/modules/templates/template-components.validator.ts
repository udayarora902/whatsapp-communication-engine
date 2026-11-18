// Shape checks for template components submitted for creation. They mirror the Meta rules that
// most often cause rejections so tenants get a precise local error instead of a provider error.

type Json = Record<string, unknown>;

const BUTTON_TYPES = new Set([
  'QUICK_REPLY',
  'URL',
  'PHONE_NUMBER',
  'COPY_CODE',
  'FLOW',
  'CATALOG',
  'MPM',
  'OTP',
  'VOICE_CALL',
  'SPM',
]);
const TEXT_REQUIRED = new Set(['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'FLOW', 'CATALOG', 'MPM']);
const SINGLE_BUTTONS = new Set(['COPY_CODE', 'FLOW', 'CATALOG', 'MPM']);
const CARD_BUTTON_TYPES = new Set(['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'SPM']);
const CARD_HEADER_FORMATS = new Set(['IMAGE', 'VIDEO', 'PRODUCT']);
const MAX_CARDS = 10;

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(obj) : [];
}

function upper(value: unknown): string {
  return typeof value === 'string' ? value.toUpperCase() : '';
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function checkButtons(buttons: Json[], path: string, errors: string[]): void {
  if (buttons.length === 0 || buttons.length > 10) {
    errors.push(`${path} must contain between 1 and 10 buttons`);
  }
  const counts = new Map<string, number>();
  buttons.forEach((button, index) => {
    const type = upper(button.type);
    const where = `${path}[${index}]`;
    counts.set(type, (counts.get(type) ?? 0) + 1);
    if (!BUTTON_TYPES.has(type)) {
      errors.push(`${where} has unsupported type ${String(button.type)}`);
      return;
    }
    const label = textOf(button.text);
    if (TEXT_REQUIRED.has(type) && (!label || label.length > 25)) {
      errors.push(`${where} text is required and must be at most 25 characters`);
    }
    if (type === 'URL' && !textOf(button.url)) {
      errors.push(`${where} url is required`);
    }
    if (type === 'PHONE_NUMBER' && !textOf(button.phone_number)) {
      errors.push(`${where} phone_number is required`);
    }
    if (type === 'COPY_CODE') {
      const example = Array.isArray(button.example) ? button.example[0] : button.example;
      if (typeof example !== 'string' || example.length === 0 || example.length > 15) {
        errors.push(`${where} example coupon code is required and must be at most 15 characters`);
      }
    }
    if (type === 'FLOW') {
      checkFlowButton(button, where, errors);
    }
  });
  for (const type of SINGLE_BUTTONS) {
    if ((counts.get(type) ?? 0) > 1) {
      errors.push(`${path} may contain at most one ${type} button`);
    }
  }
}

function checkFlowButton(button: Json, where: string, errors: string[]): void {
  if (!button.flow_id && !button.flow_name && !button.flow_json) {
    errors.push(`${where} needs one of flow_id, flow_name or flow_json`);
  }
  const action = button.flow_action === undefined ? 'navigate' : button.flow_action;
  if (action !== 'navigate' && action !== 'data_exchange') {
    errors.push(`${where} flow_action must be navigate or data_exchange`);
  }
  if (
    action === 'navigate' &&
    button.navigate_screen !== undefined &&
    !textOf(button.navigate_screen)
  ) {
    errors.push(`${where} navigate_screen must be a screen id`);
  }
}

function checkCarousel(component: Json, errors: string[]): void {
  const cards = list(component.cards);
  if (cards.length === 0 || cards.length > MAX_CARDS) {
    errors.push(`CAROUSEL must contain between 1 and ${MAX_CARDS} cards`);
    return;
  }
  let signature: string | undefined;
  cards.forEach((card, index) => {
    const where = `CAROUSEL card ${index}`;
    const parts = list(card.components);
    const header = parts.find((c) => upper(c.type) === 'HEADER');
    const format = upper(header?.format);
    if (!header || !CARD_HEADER_FORMATS.has(format)) {
      errors.push(`${where} needs a HEADER with format IMAGE, VIDEO or PRODUCT`);
    }
    const body = parts.find((c) => upper(c.type) === 'BODY');
    if (format !== 'PRODUCT' && (!textOf(body?.text) || (textOf(body?.text) ?? '').length > 160)) {
      errors.push(`${where} BODY text is required and must be at most 160 characters`);
    }
    const buttons = list(parts.find((c) => upper(c.type) === 'BUTTONS')?.buttons);
    if (buttons.length === 0 || buttons.length > 2) {
      errors.push(`${where} must have one or two buttons`);
    }
    buttons.forEach((button, b) => {
      if (!CARD_BUTTON_TYPES.has(upper(button.type))) {
        errors.push(`${where} button ${b} must be QUICK_REPLY, URL, PHONE_NUMBER or SPM`);
      }
    });
    const current = `${format}|${buttons.map((b) => upper(b.type)).join(',')}`;
    if (signature !== undefined && current !== signature) {
      errors.push(`${where} must use the same header format and buttons as card 0`);
    }
    signature = signature ?? current;
  });
}

function checkLimitedTimeOffer(component: Json, hasFooter: boolean, errors: string[]): void {
  const offer = obj(component.limited_time_offer);
  const label = textOf(offer.text);
  if (!label || label.length > 16) {
    errors.push('LIMITED_TIME_OFFER text is required and must be at most 16 characters');
  }
  if (offer.has_expiration !== undefined && typeof offer.has_expiration !== 'boolean') {
    errors.push('LIMITED_TIME_OFFER has_expiration must be a boolean');
  }
  if (hasFooter) {
    errors.push('LIMITED_TIME_OFFER templates cannot have a FOOTER');
  }
}

export function assertTemplateComponentsShape(components: unknown): string[] {
  const errors: string[] = [];
  const items = Array.isArray(components) ? components.map(obj) : [];
  if (items.length === 0) {
    errors.push('components must be a non empty array');
    return errors;
  }
  const bodies = items.filter((c) => upper(c.type) === 'BODY');
  if (bodies.length !== 1) {
    errors.push('exactly one BODY component is required');
  } else if (!textOf(bodies[0].text) || (textOf(bodies[0].text) ?? '').length > 1024) {
    errors.push('BODY text is required and must be at most 1024 characters');
  }
  const headers = items.filter((c) => upper(c.type) === 'HEADER');
  if (headers.length > 1) {
    errors.push('at most one HEADER component is allowed');
  }
  if (upper(headers[0]?.format) === 'TEXT' && (textOf(headers[0]?.text)?.length ?? 0) > 60) {
    errors.push('HEADER text must be at most 60 characters');
  }
  const hasFooter = items.some((c) => upper(c.type) === 'FOOTER');
  const buttons = items.filter((c) => upper(c.type) === 'BUTTONS');
  if (buttons.length > 1) {
    errors.push('at most one BUTTONS component is allowed');
  }
  buttons.forEach((c) => checkButtons(list(c.buttons), 'BUTTONS', errors));
  const carousel = items.find((c) => upper(c.type) === 'CAROUSEL');
  if (carousel) {
    checkCarousel(carousel, errors);
    if (headers.length > 0 || hasFooter || buttons.length > 0) {
      errors.push('CAROUSEL templates only allow a BODY next to the carousel');
    }
  }
  const offer = items.find((c) => upper(c.type) === 'LIMITED_TIME_OFFER');
  if (offer) {
    checkLimitedTimeOffer(offer, hasFooter, errors);
  }
  return errors;
}
