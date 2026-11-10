import { JsonSchemaLite } from '../llm/llm-provider.interface';
import { isJsonSchemaLite, validateJsonSchemaLite } from './json-schema-lite';

const schema: JsonSchemaLite = {
  type: 'object',
  properties: {
    orderId: { type: 'string' },
    quantity: { type: 'integer' },
    price: { type: 'number' },
    rush: { type: 'boolean' },
    priority: { type: 'string', enum: ['LOW', 'HIGH'] },
  },
  required: ['orderId'],
};

describe('validateJsonSchemaLite', () => {
  it('accepts a valid input and strips null values', () => {
    const result = validateJsonSchemaLite(schema, {
      orderId: '1',
      quantity: 2,
      price: 9.5,
      rush: true,
      priority: 'LOW',
      extra: null,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        orderId: '1',
        quantity: 2,
        price: 9.5,
        rush: true,
        priority: 'LOW',
      });
    }
  });

  it('reports missing required, wrong types, enum violations and unknown keys', () => {
    const result = validateJsonSchemaLite(schema, {
      quantity: 1.5,
      price: 'x',
      rush: 'yes',
      priority: 'MEDIUM',
      bogus: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining([
          'missing required property "orderId"',
          'property "quantity" must be of type integer',
          'property "price" must be of type number',
          'property "rush" must be of type boolean',
          'property "priority" must be one of LOW, HIGH',
          'unknown property "bogus"',
        ]),
      );
    }
  });

  it('allows unknown keys when additionalProperties is true', () => {
    const result = validateJsonSchemaLite(
      { ...schema, additionalProperties: true },
      { orderId: 'a', extra: 'ok' },
    );
    expect(result.ok).toBe(true);
  });

  it('rejects non object inputs', () => {
    expect(validateJsonSchemaLite(schema, 'nope').ok).toBe(false);
    expect(validateJsonSchemaLite(schema, [1]).ok).toBe(false);
    expect(validateJsonSchemaLite(schema, null).ok).toBe(false);
  });
});

describe('isJsonSchemaLite', () => {
  it('accepts the supported subset', () => {
    expect(isJsonSchemaLite(schema)).toBe(true);
  });

  it('rejects unsupported property types, bad enums and unknown required keys', () => {
    expect(isJsonSchemaLite({ type: 'object', properties: { a: { type: 'array' } } })).toBe(false);
    expect(
      isJsonSchemaLite({ type: 'object', properties: { a: { type: 'string', enum: [] } } }),
    ).toBe(false);
    expect(
      isJsonSchemaLite({ type: 'object', properties: { a: { type: 'string' } }, required: ['b'] }),
    ).toBe(false);
    expect(isJsonSchemaLite({ type: 'string' })).toBe(false);
  });
});
