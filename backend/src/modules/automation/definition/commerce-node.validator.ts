import { validate as isUuid } from 'uuid';
import { SHOPIFY_CANCEL_REASONS } from '../../integrations/connectors/shopify/shopify-admin.api';
import { MAX_REPLY_IDS } from './commerce-node.types';
import { MAX_WAIT_SECONDS } from './workflow-definition.types';

type Config = Record<string, unknown>;

const SAVE_AS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const DISCOUNT_PREFIX = /^[A-Za-z0-9_-]{0,20}$/;
const MAX_TAGS = 10;
const MAX_EXPIRY_HOURS = 24 * 90;

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function isNumberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function checkIntegrationId(config: Config, errors: string[]): void {
  if (
    config.integrationId !== undefined &&
    !(isText(config.integrationId, 64) && isUuid(config.integrationId))
  ) {
    errors.push('integrationId must be a UUID when present');
  }
}

function checkOrderId(config: Config, errors: string[]): void {
  if (config.orderId !== undefined && !isText(config.orderId, 200)) {
    errors.push('orderId must be a non empty string template when present');
  }
}

function checkTags(value: unknown, field: string, errors: string[], required: boolean): void {
  if (value === undefined && !required) return;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_TAGS ||
    value.some((tag) => !isText(tag, 40) || String(tag).includes(','))
  ) {
    errors.push(`${field} must be 1 to ${MAX_TAGS} tags of at most 40 characters without commas`);
  }
}

function checkSaveAs(config: Config, errors: string[]): void {
  if (!(typeof config.saveAs === 'string' && SAVE_AS_PATTERN.test(config.saveAs))) {
    errors.push('saveAs is required and must be an identifier (letters, digits, underscore)');
  }
}

export function validateWaitForReply(config: Config, errors: string[]): void {
  const ids = config.replyIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_REPLY_IDS ||
    ids.some((id) => !isText(id, 256))
  ) {
    errors.push(`replyIds must be 1 to ${MAX_REPLY_IDS} non empty strings`);
  } else if (new Set(ids).size !== ids.length) {
    errors.push('replyIds must be unique');
  }
  const timeout = config.timeoutSeconds;
  if (
    !Number.isInteger(timeout) ||
    (timeout as number) < 60 ||
    (timeout as number) > MAX_WAIT_SECONDS
  ) {
    errors.push(`timeoutSeconds must be an integer between 60 and ${MAX_WAIT_SECONDS}`);
  }
  if (config.matchRepliedMessage !== undefined && typeof config.matchRepliedMessage !== 'boolean') {
    errors.push('matchRepliedMessage must be a boolean');
  }
}

export function validateShopifyTagOrder(config: Config, errors: string[]): void {
  checkIntegrationId(config, errors);
  checkOrderId(config, errors);
  checkTags(config.tags, 'tags', errors, true);
}

export function validateShopifyCancelOrder(config: Config, errors: string[]): void {
  checkIntegrationId(config, errors);
  checkOrderId(config, errors);
  if (config.reason !== undefined && !SHOPIFY_CANCEL_REASONS.includes(String(config.reason))) {
    errors.push(`reason must be one of ${SHOPIFY_CANCEL_REASONS.join(', ')}`);
  }
  checkTags(config.tags, 'tags', errors, false);
}

export function validateShopifyAddNote(config: Config, errors: string[]): void {
  checkIntegrationId(config, errors);
  checkOrderId(config, errors);
  if (!isText(config.note, 2000)) {
    errors.push('note is required (max 2000 characters)');
  }
}

export function validateShopifyCreateDiscount(config: Config, errors: string[]): void {
  checkIntegrationId(config, errors);
  checkSaveAs(config, errors);
  if (!isText(config.title, 255)) {
    errors.push('title is required (max 255 characters)');
  }
  const hasPercent = config.percentage !== undefined;
  const hasFixed = config.fixedAmount !== undefined;
  if (hasPercent === hasFixed) {
    errors.push('exactly one of percentage or fixedAmount is required');
  }
  if (hasPercent && !isNumberIn(config.percentage, 1, 100)) {
    errors.push('percentage must be a number between 1 and 100');
  }
  if (hasFixed && !isNumberIn(config.fixedAmount, 1, 1_000_000)) {
    errors.push('fixedAmount must be a positive number');
  }
  if (
    !Number.isInteger(config.expiresInHours) ||
    !isNumberIn(config.expiresInHours, 1, MAX_EXPIRY_HOURS)
  ) {
    errors.push(`expiresInHours must be an integer between 1 and ${MAX_EXPIRY_HOURS}`);
  }
  if (
    config.prefix !== undefined &&
    !(typeof config.prefix === 'string' && DISCOUNT_PREFIX.test(config.prefix))
  ) {
    errors.push('prefix may only contain letters, digits, dash and underscore (max 20)');
  }
}

export function validateRazorpayPaymentLink(config: Config, errors: string[]): void {
  checkIntegrationId(config, errors);
  checkOrderId(config, errors);
  checkSaveAs(config, errors);
  for (const field of ['amount', 'currency', 'description']) {
    if (config[field] !== undefined && !isText(config[field], 500)) {
      errors.push(`${field} must be a non empty string template when present`);
    }
  }
  if (config.discountPercent !== undefined && !isNumberIn(config.discountPercent, 0, 90)) {
    errors.push('discountPercent must be a number between 0 and 90');
  }
  if (
    config.expiresInHours !== undefined &&
    !isNumberIn(config.expiresInHours, 1, MAX_EXPIRY_HOURS)
  ) {
    errors.push(`expiresInHours must be between 1 and ${MAX_EXPIRY_HOURS}`);
  }
  if (
    config.callbackUrl !== undefined &&
    !(isText(config.callbackUrl, 2048) && /^https:\/\//i.test(config.callbackUrl))
  ) {
    errors.push('callbackUrl must be an https URL');
  }
}
