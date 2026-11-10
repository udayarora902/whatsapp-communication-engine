import { validate as isUuid } from 'uuid';
import { validateConditionGroup } from '../expressions/condition-evaluator';
import { validateGoogleSheetsAppend } from './google-sheets-node.validator';
import { isValidPath } from '../expressions/path-resolver';
import { parseCronExpression } from '../triggers/cron-matcher';
import {
  MAX_WAIT_SECONDS,
  NodeType,
  WAITABLE_EVENTS,
  WorkflowNode,
  isTriggerType,
} from './workflow-definition.types';

type Config = Record<string, unknown>;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const OPT_IN_STATUSES = ['UNKNOWN', 'OPTED_IN', 'OPTED_OUT'];
const SAVE_AS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function isNonEmptyString(value: unknown, max = 4096): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function isPlainObject(value: unknown): value is Config {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateCommon(config: Config, errors: string[]): void {
  if (config.retry !== undefined) {
    const retry = config.retry as Config;
    const max = isPlainObject(retry) ? retry.maxAttempts : undefined;
    if (!Number.isInteger(max) || (max as number) < 1 || (max as number) > 10) {
      errors.push('retry.maxAttempts must be an integer between 1 and 10');
    }
  }
  if (config.onError !== undefined && config.onError !== 'fail' && config.onError !== 'continue') {
    errors.push('onError must be "fail" or "continue"');
  }
}

function validateTrigger(config: Config, errors: string[]): void {
  if (!isTriggerType(config.type)) {
    errors.push('trigger type is not supported');
    return;
  }
  if (config.type === 'scheduled') {
    if (!isNonEmptyString(config.cron, 100) || !parseCronExpression(config.cron)) {
      errors.push('scheduled trigger requires a valid five field cron expression');
    }
    if (!isNonEmptyString(config.segmentId) || !isUuid(config.segmentId)) {
      errors.push('scheduled trigger requires a segmentId');
    }
  }
  if (config.filters !== undefined) {
    errors.push(...validateConditionGroup(config.filters, 'filters'));
  }
}

function validateWait(config: Config, errors: string[]): void {
  const modes = ['durationSeconds', 'untilTime', 'untilEvent'].filter(
    (k) => config[k] !== undefined,
  );
  if (modes.length !== 1) {
    errors.push('wait requires exactly one of durationSeconds, untilTime or untilEvent');
    return;
  }
  if (config.durationSeconds !== undefined) {
    const seconds = config.durationSeconds;
    if (
      !Number.isInteger(seconds) ||
      (seconds as number) < 1 ||
      (seconds as number) > MAX_WAIT_SECONDS
    ) {
      errors.push(`durationSeconds must be an integer between 1 and ${MAX_WAIT_SECONDS}`);
    }
  }
  if (
    config.untilTime !== undefined &&
    !(typeof config.untilTime === 'string' && TIME_OF_DAY_PATTERN.test(config.untilTime))
  ) {
    errors.push('untilTime must use the HH:mm 24 hour format');
  }
  if (config.timezone !== undefined && !isNonEmptyString(config.timezone, 64)) {
    errors.push('timezone must be an IANA zone name when present');
  }
  if (config.untilEvent !== undefined) {
    const until = config.untilEvent as Config;
    if (
      !isPlainObject(until) ||
      !(WAITABLE_EVENTS as readonly string[]).includes(String(until.event))
    ) {
      errors.push(`untilEvent.event must be one of ${WAITABLE_EVENTS.join(', ')}`);
    }
    const timeout = isPlainObject(until) ? until.timeoutSeconds : undefined;
    if (
      !Number.isInteger(timeout) ||
      (timeout as number) < 1 ||
      (timeout as number) > MAX_WAIT_SECONDS
    ) {
      errors.push('untilEvent.timeoutSeconds must be a positive integer');
    }
  }
}

function validateSendMessage(config: Config, errors: string[]): void {
  if (!isNonEmptyString(config.channelId) || !isUuid(config.channelId)) {
    errors.push('channelId must be a UUID');
  }
  if (config.type === 'TEXT') {
    if (!isNonEmptyString(config.text, 4096)) {
      errors.push('text is required for TEXT messages and may not exceed 4096 characters');
    }
  } else if (config.type === 'TEMPLATE') {
    const template = config.template as Config;
    if (
      !isPlainObject(template) ||
      !isNonEmptyString(template.name, 512) ||
      !isNonEmptyString(template.language, 16)
    ) {
      errors.push('template.name and template.language are required for TEMPLATE messages');
    } else if (template.variables !== undefined) {
      const vars = template.variables;
      if (!Array.isArray(vars) || vars.some((v) => typeof v !== 'string')) {
        errors.push('template.variables must be an array of strings');
      }
    }
  } else {
    errors.push('type must be TEXT or TEMPLATE');
  }
}

function validateHttp(config: Config, errors: string[]): void {
  if (!HTTP_METHODS.includes(String(config.method))) {
    errors.push(`method must be one of ${HTTP_METHODS.join(', ')}`);
  }
  if (!isNonEmptyString(config.url, 2048) || !/^https?:\/\//i.test(config.url)) {
    errors.push('url must start with http:// or https://');
  }
  if (config.headers !== undefined) {
    const headers = config.headers;
    if (!isPlainObject(headers) || Object.values(headers).some((v) => typeof v !== 'string')) {
      errors.push('headers must be an object of string values');
    }
  }
  if (config.body !== undefined && typeof config.body !== 'string' && !isPlainObject(config.body)) {
    errors.push('body must be a string template or an object');
  }
  if (config.timeoutMs !== undefined) {
    const t = config.timeoutMs;
    if (!Number.isInteger(t) || (t as number) < 100 || (t as number) > 30000) {
      errors.push('timeoutMs must be an integer between 100 and 30000');
    }
  }
  if (
    config.saveAs !== undefined &&
    !(typeof config.saveAs === 'string' && SAVE_AS_PATTERN.test(config.saveAs))
  ) {
    errors.push('saveAs must be an identifier (letters, digits, underscore)');
  }
  if (config.allowPrivateTargets !== undefined && typeof config.allowPrivateTargets !== 'boolean') {
    errors.push('allowPrivateTargets must be a boolean');
  }
}

function validateUpdateContact(config: Config, errors: string[]): void {
  const hasAttributes = config.attributes !== undefined;
  const hasOptIn = config.optInStatus !== undefined;
  if (!hasAttributes && !hasOptIn) {
    errors.push('update_contact requires attributes or optInStatus');
  }
  if (
    hasAttributes &&
    (!isPlainObject(config.attributes) || Object.keys(config.attributes).length === 0)
  ) {
    errors.push('attributes must be a non empty object');
  }
  if (hasOptIn && !OPT_IN_STATUSES.includes(String(config.optInStatus))) {
    errors.push(`optInStatus must be one of ${OPT_IN_STATUSES.join(', ')}`);
  }
}

const VALIDATORS: Record<NodeType, (config: Config, errors: string[]) => void> = {
  trigger: validateTrigger,
  condition: (config, errors) => errors.push(...validateConditionGroup(config.condition)),
  branch: (config, errors) => {
    if (!isValidPath(config.expression)) {
      errors.push('expression must be a dotted path such as event.payload.status');
    }
    const cases = config.cases;
    if (
      !Array.isArray(cases) ||
      cases.length === 0 ||
      cases.some((c) => !isNonEmptyString(c, 100))
    ) {
      errors.push('cases must be a non empty array of strings');
    } else if (new Set(cases).size !== cases.length) {
      errors.push('cases must be unique');
    }
  },
  wait: validateWait,
  send_message: validateSendMessage,
  add_tag: (config, errors) => {
    if (!isNonEmptyString(config.tag, 64)) errors.push('tag is required (max 64 characters)');
  },
  remove_tag: (config, errors) => {
    if (!isNonEmptyString(config.tag, 64)) errors.push('tag is required (max 64 characters)');
  },
  update_contact: validateUpdateContact,
  assign_conversation: (config, errors) => {
    const team = config.teamId;
    const assignee = config.assigneeId;
    if (team === undefined && assignee === undefined) {
      errors.push('assign_conversation requires teamId or assigneeId');
    }
    if (team !== undefined && !(isNonEmptyString(team) && isUuid(team)))
      errors.push('teamId must be a UUID');
    if (assignee !== undefined && !(isNonEmptyString(assignee) && isUuid(assignee))) {
      errors.push('assigneeId must be a UUID');
    }
  },
  http_request: validateHttp,
  invoke_ai_agent: (config, errors) => {
    if (!isNonEmptyString(config.agentId) || !isUuid(config.agentId))
      errors.push('agentId must be a UUID');
  },
  notify: (config, errors) => {
    if (!isNonEmptyString(config.title, 200)) errors.push('title is required (max 200 characters)');
    if (config.body !== undefined && !isNonEmptyString(config.body, 2000)) {
      errors.push('body must be a string of at most 2000 characters');
    }
    if (
      config.userId !== undefined &&
      !(isNonEmptyString(config.userId) && isUuid(config.userId))
    ) {
      errors.push('userId must be a UUID');
    }
  },
  google_sheets_append: validateGoogleSheetsAppend,
  end: () => undefined,
};

// Returns readable messages for a node config. An empty array means the config is acceptable.
export function validateNodeConfig(node: WorkflowNode): string[] {
  const errors: string[] = [];
  if (!isPlainObject(node.config)) {
    return ['config must be an object'];
  }
  validateCommon(node.config, errors);
  VALIDATORS[node.type](node.config, errors);
  return errors;
}
