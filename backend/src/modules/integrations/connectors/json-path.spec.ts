import { parsePath, resolveNumber, resolvePath, resolveString } from './json-path';

describe('json path resolver', () => {
  const doc = {
    customer: { phone: '+911234567890', 'first-name': 'Ravi', tags: ['vip', 'new'] },
    items: [{ price: '10.5' }, { price: 3 }],
    count: 0,
  };

  it('parses dot and bracket segments', () => {
    expect(parsePath('$.customer.phone')).toEqual(['customer', 'phone']);
    expect(parsePath('$.items[1].price')).toEqual(['items', '1', 'price']);
    expect(parsePath('$[\'customer\']["first-name"]')).toEqual(['customer', 'first-name']);
    expect(parsePath('customer.tags[0]')).toEqual(['customer', 'tags', '0']);
  });

  it('resolves values', () => {
    expect(resolvePath(doc, '$.customer.phone')).toBe('+911234567890');
    expect(resolvePath(doc, "$.customer['first-name']")).toBe('Ravi');
    expect(resolvePath(doc, '$.customer.tags[1]')).toBe('new');
    expect(resolvePath(doc, '$.items[0].price')).toBe('10.5');
    expect(resolvePath(doc, '$')).toBe(doc);
  });

  it('returns undefined for missing or mistyped paths', () => {
    expect(resolvePath(doc, '$.missing.deep')).toBeUndefined();
    expect(resolvePath(doc, '$.items.price')).toBeUndefined();
    expect(resolvePath(doc, '$.customer.phone.x')).toBeUndefined();
    expect(resolvePath(doc, undefined)).toBeUndefined();
    expect(() => parsePath('$.items[0')).toThrow();
  });

  it('coerces strings and numbers', () => {
    expect(resolveNumber(doc, '$.items[0].price')).toBe(10.5);
    expect(resolveNumber(doc, '$.items[1].price')).toBe(3);
    expect(resolveString(doc, '$.count')).toBe('0');
    expect(resolveNumber(doc, '$.customer.phone.none')).toBeUndefined();
  });
});
