// Structural check of a Flow JSON document before it is stored or uploaded. It catches the
// mistakes Meta reports most often (missing version, screens without ids, empty layouts, no
// terminal screen) without re-implementing the full Meta schema, which Meta validates on upload.

type Json = Record<string, unknown>;

export const MAX_FLOW_JSON_BYTES = 200_000;
const MAX_SCREENS = 100;
const MAX_DEPTH = 12;
const VERSION = /^\d+\.\d+$/;
const SCREEN_ID = /^[A-Za-z][A-Za-z0-9_]*$/;
const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,63}$/;

function isObject(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function checkChildren(children: unknown, path: string, depth: number, errors: string[]): void {
  if (!Array.isArray(children)) {
    errors.push(`${path} must be an array`);
    return;
  }
  if (depth > MAX_DEPTH) {
    errors.push(`${path} is nested deeper than ${MAX_DEPTH} levels`);
    return;
  }
  children.forEach((child, index) => {
    const where = `${path}[${index}]`;
    if (!isObject(child) || typeof child.type !== 'string' || child.type.length === 0) {
      errors.push(`${where} must be an object with a component type`);
      return;
    }
    if (child.children !== undefined) {
      checkChildren(child.children, `${where}.children`, depth + 1, errors);
    }
  });
}

function checkScreen(screen: unknown, index: number, ids: Set<string>, errors: string[]): boolean {
  const where = `screens[${index}]`;
  if (!isObject(screen)) {
    errors.push(`${where} must be an object`);
    return false;
  }
  if (typeof screen.id !== 'string' || !SCREEN_ID.test(screen.id)) {
    errors.push(`${where}.id must start with a letter and contain letters, digits or underscores`);
  } else if (ids.has(screen.id)) {
    errors.push(`${where}.id ${screen.id} is used by another screen`);
  } else {
    ids.add(screen.id);
  }
  if (screen.terminal !== undefined && typeof screen.terminal !== 'boolean') {
    errors.push(`${where}.terminal must be a boolean`);
  }
  const layout = screen.layout;
  if (!isObject(layout) || typeof layout.type !== 'string') {
    errors.push(`${where}.layout must be an object with a type`);
  } else if (!Array.isArray(layout.children) || layout.children.length === 0) {
    errors.push(`${where}.layout.children must be a non empty array`);
  } else {
    checkChildren(layout.children, `${where}.layout.children`, 1, errors);
  }
  return screen.terminal === true;
}

function checkRouting(routing: unknown, ids: Set<string>, errors: string[]): void {
  if (routing === undefined) {
    return;
  }
  if (!isObject(routing)) {
    errors.push('routing_model must be an object');
    return;
  }
  for (const [from, targets] of Object.entries(routing)) {
    if (!ids.has(from)) {
      errors.push(`routing_model references unknown screen ${from}`);
    }
    if (!Array.isArray(targets) || targets.some((t) => typeof t !== 'string' || !ids.has(t))) {
      errors.push(`routing_model.${from} must list existing screen ids`);
    }
  }
}

function checkWhatsAppCommunicationEngine(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  if (!isObject(value)) {
    errors.push('whatsapp-communication-engine must be an object');
    return;
  }
  const mapping = value.attributeMapping;
  if (mapping === undefined) {
    return;
  }
  if (!isObject(mapping)) {
    errors.push('whatsapp_communication_engine.attributeMapping must map response fields to attribute keys');
    return;
  }
  for (const [field, attribute] of Object.entries(mapping)) {
    if (typeof attribute !== 'string' || !ATTRIBUTE_KEY.test(attribute)) {
      errors.push(`whatsapp_communication_engine.attributeMapping.${field} must be a contact attribute key`);
    }
  }
}

export function validateFlowDefinition(definition: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(definition)) {
    return ['definition must be a Flow JSON object'];
  }
  if (Buffer.byteLength(JSON.stringify(definition)) > MAX_FLOW_JSON_BYTES) {
    errors.push(`definition must be at most ${MAX_FLOW_JSON_BYTES} bytes`);
  }
  if (typeof definition.version !== 'string' || !VERSION.test(definition.version)) {
    errors.push('version must be a string such as "6.0"');
  }
  if (
    definition.data_api_version !== undefined &&
    (typeof definition.data_api_version !== 'string' || !VERSION.test(definition.data_api_version))
  ) {
    errors.push('data_api_version must be a string such as "3.0"');
  }
  const screens = definition.screens;
  if (!Array.isArray(screens) || screens.length === 0 || screens.length > MAX_SCREENS) {
    errors.push(`screens must be an array of 1 to ${MAX_SCREENS} screens`);
    return errors;
  }
  const ids = new Set<string>();
  const terminal = screens.map((screen, index) => checkScreen(screen, index, ids, errors));
  if (!terminal.some(Boolean)) {
    errors.push('at least one screen must be terminal');
  }
  checkRouting(definition.routing_model, ids, errors);
  checkWhatsAppCommunicationEngine(definition.whatsapp_communication_engine, errors);
  return errors;
}
