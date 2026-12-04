import { z } from 'zod';
import type { AttributeDefinition } from '../types';

// Attribute inputs are edited as text and converted on save. The checks mirror the API's
// validateAttributesAgainst so a wrong type is caught next to the field instead of after a round trip.
export function attributeFieldSchema(def: AttributeDefinition) {
  const base = z.string().trim();
  const required = (s: z.ZodString) => (def.isRequired ? s.min(1, `${def.label} is required`) : s);
  switch (def.type) {
    case 'NUMBER':
      return required(base).refine((v) => v === '' || Number.isFinite(Number(v)), 'Enter a number');
    case 'DATE':
      return required(base).refine((v) => v === '' || !Number.isNaN(Date.parse(v)), 'Enter a date');
    case 'ENUM':
      return required(base).refine((v) => v === '' || (def.options ?? []).includes(v), 'Pick one of the listed values');
    case 'JSON':
      return required(base).refine((v) => {
        if (v === '') return true;
        try {
          JSON.parse(v);
          return true;
        } catch {
          return false;
        }
      }, 'Enter valid JSON');
    case 'BOOLEAN':
      return required(base).refine((v) => v === '' || v === 'true' || v === 'false', 'Choose yes or no');
    default:
      return required(base.max(1000, 'Keep this under 1000 characters'));
  }
}

export function attributesSchema(defs: AttributeDefinition[]) {
  return z.object(Object.fromEntries(defs.map((d) => [d.key, attributeFieldSchema(d)])));
}

export function attributeToText(def: AttributeDefinition, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (def.type === 'JSON') return JSON.stringify(value);
  if (def.type === 'DATE' && typeof value === 'string') return value.slice(0, 10);
  return String(value);
}

export function textToAttribute(def: AttributeDefinition, text: string): unknown {
  const v = text.trim();
  if (v === '') return null;
  switch (def.type) {
    case 'NUMBER':
      return Number(v);
    case 'BOOLEAN':
      return v === 'true';
    case 'JSON':
      return JSON.parse(v) as unknown;
    default:
      return v;
  }
}
