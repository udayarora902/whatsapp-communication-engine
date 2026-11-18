// Helpers for reading the stored Flow JSON. The whatsapp-communication-engine key is ours and is stripped before the
// JSON is uploaded to Meta, which rejects unknown top level properties.

type Json = Record<string, unknown>;

export const WHATSAPP_COMMUNICATION_ENGINE_KEY = 'whatsapp_communication_engine';

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

export function attributeMapping(definition: unknown): Record<string, string> {
  const mapping = obj(obj(obj(definition)[WHATSAPP_COMMUNICATION_ENGINE_KEY]).attributeMapping);
  const out: Record<string, string> = {};
  for (const [field, attribute] of Object.entries(mapping)) {
    if (typeof attribute === 'string' && attribute.length > 0) {
      out[field] = attribute;
    }
  }
  return out;
}

export function firstScreenId(definition: unknown): string | undefined {
  const screens = obj(definition).screens;
  if (!Array.isArray(screens) || screens.length === 0) {
    return undefined;
  }
  const id = obj(screens[0]).id;
  return typeof id === 'string' ? id : undefined;
}

export function metaFlowJson(definition: unknown): string {
  const copy: Json = { ...obj(definition) };
  delete copy[WHATSAPP_COMMUNICATION_ENGINE_KEY];
  return JSON.stringify(copy);
}

export type FlowFieldValue = string | number | boolean | null | Array<string | number | boolean>;

// Flattens a response_json into scalar fields. Nested objects become dot separated keys, arrays of
// scalars (checkbox groups) are kept, and the flow_token is dropped because it is not an answer.
export function flattenFlowResponse(response: Json, prefix = ''): Record<string, FlowFieldValue> {
  const out: Record<string, FlowFieldValue> = {};
  for (const [key, value] of Object.entries(response)) {
    if (!prefix && key === 'flow_token') {
      continue;
    }
    const name = prefix ? `${prefix}.${key}` : key;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[name] = value as FlowFieldValue;
    } else if (Array.isArray(value)) {
      out[name] = value.filter((v) => ['string', 'number', 'boolean'].includes(typeof v)) as Array<
        string | number | boolean
      >;
    } else if (typeof value === 'object') {
      Object.assign(out, flattenFlowResponse(value as Json, name));
    }
  }
  return out;
}
