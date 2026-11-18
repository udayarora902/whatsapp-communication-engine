import { validate as isUuid } from 'uuid';

type Config = Record<string, unknown>;

// WhatsApp templates carry at most ten quick reply buttons; payloads are capped at 256 bytes.
const MAX_QUICK_REPLIES = 10;

function isNonEmptyString(value: unknown, max = 4096): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function isPlainObject(value: unknown): value is Config {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateTemplate(template: unknown, errors: string[]): void {
  if (
    !isPlainObject(template) ||
    !isNonEmptyString(template.name, 512) ||
    !isNonEmptyString(template.language, 16)
  ) {
    errors.push('template.name and template.language are required for TEMPLATE messages');
    return;
  }
  const vars = template.variables;
  if (vars !== undefined && (!Array.isArray(vars) || vars.some((v) => typeof v !== 'string'))) {
    errors.push('template.variables must be an array of strings');
  }
  const payloads = template.quickReplyPayloads;
  if (
    payloads !== undefined &&
    (!Array.isArray(payloads) ||
      payloads.length === 0 ||
      payloads.length > MAX_QUICK_REPLIES ||
      payloads.some((p) => !isNonEmptyString(p, 256)))
  ) {
    errors.push(
      `template.quickReplyPayloads must be 1 to ${MAX_QUICK_REPLIES} strings of at most 256 characters`,
    );
  }
}

export function validateSendMessage(config: Config, errors: string[]): void {
  if (!isNonEmptyString(config.channelId) || !isUuid(config.channelId)) {
    errors.push('channelId must be a UUID');
  }
  if (config.type === 'TEXT') {
    if (!isNonEmptyString(config.text, 4096)) {
      errors.push('text is required for TEXT messages and may not exceed 4096 characters');
    }
  } else if (config.type === 'TEMPLATE') {
    validateTemplate(config.template, errors);
  } else {
    errors.push('type must be TEXT or TEMPLATE');
  }
  if (config.trackLinks !== undefined && typeof config.trackLinks !== 'boolean') {
    errors.push('trackLinks must be a boolean');
  }
}
