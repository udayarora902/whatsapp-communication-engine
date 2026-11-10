import { AttributeType, ContactAttributeDefinition } from '@prisma/client';
import { ImportMappingDto } from '../dto/imports.dto';
import { describeMappingProblems, mapImportRow } from './import-row-mapper';

const mapping = Object.assign(new ImportMappingDto(), {
  columns: {
    Phone: 'phone',
    Name: 'fullName',
    Email: 'email',
    Plan: 'attr.plan',
    Score: 'attr.score',
  },
});

const definitions: ContactAttributeDefinition[] = [
  {
    id: 'd1',
    organizationId: 'o1',
    key: 'score',
    label: 'Score',
    type: AttributeType.NUMBER,
    options: null,
    isRequired: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'd2',
    organizationId: 'o1',
    key: 'plan',
    label: 'Plan',
    type: AttributeType.ENUM,
    options: ['free', 'pro'],
    isRequired: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

describe('import row mapper', () => {
  it('normalizes national numbers with the default country', () => {
    const result = mapImportRow({ Phone: '98765 43210', Name: 'Asha Rao' }, mapping, [], 'IN');
    expect(result).toEqual({
      ok: true,
      row: { phoneE164: '+919876543210', fields: { fullName: 'Asha Rao' }, attributes: {} },
    });
  });

  it('keeps international numbers regardless of default country', () => {
    const result = mapImportRow({ Phone: '+1 (415) 555-2671' }, mapping, [], 'IN');
    expect(result.ok && result.row.phoneE164).toBe('+14155552671');
  });

  it('accepts 00 prefixed and bare country-coded numbers', () => {
    expect(mapImportRow({ Phone: '00919876543210' }, mapping, [], 'US')).toMatchObject({
      ok: true,
      row: { phoneE164: '+919876543210' },
    });
    expect(mapImportRow({ Phone: '919876543210' }, mapping, [], 'US')).toMatchObject({
      ok: true,
      row: { phoneE164: '+919876543210' },
    });
  });

  it('prefers the mapping default country over the organization country', () => {
    const withCountry = Object.assign(new ImportMappingDto(), { ...mapping, defaultCountry: 'US' });
    const result = mapImportRow({ Phone: '(415) 555-2671' }, withCountry, [], 'IN');
    expect(result.ok && result.row.phoneE164).toBe('+14155552671');
  });

  it('reports invalid and empty phones as row errors', () => {
    expect(mapImportRow({ Phone: '12' }, mapping, [], 'IN')).toEqual({
      ok: false,
      message: 'invalid phone number: 12',
    });
    expect(mapImportRow({ Name: 'No phone' }, mapping, [], 'IN')).toEqual({
      ok: false,
      message: 'phone is empty',
    });
  });

  it('coerces attributes by definition type and validates enums', () => {
    const good = mapImportRow(
      { Phone: '+919876543210', Plan: 'pro', Score: '42' },
      mapping,
      definitions,
      'IN',
    );
    expect(good.ok && good.row.attributes).toEqual({ plan: 'pro', score: 42 });
    const bad = mapImportRow({ Phone: '+919876543210', Plan: 'gold' }, mapping, definitions, 'IN');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toContain('plan must be one of free, pro');
  });

  it('rejects malformed emails and derives full name from parts', () => {
    const byParts = Object.assign(new ImportMappingDto(), {
      columns: { Phone: 'phone', First: 'firstName', Last: 'lastName' },
    });
    const result = mapImportRow(
      { Phone: '+919876543210', First: 'Asha', Last: 'Rao' },
      byParts,
      [],
      'IN',
    );
    expect(result.ok && result.row.fields.fullName).toBe('Asha Rao');
    expect(mapImportRow({ Phone: '+919876543210', Email: 'nope' }, mapping, [], 'IN')).toEqual({
      ok: false,
      message: 'invalid email: nope',
    });
  });

  it('describes mapping problems', () => {
    const broken = Object.assign(new ImportMappingDto(), {
      columns: { Name: 'fullName', X: 'nope' },
    });
    expect(describeMappingProblems(broken)).toEqual([
      'mapping.columns must map one column to phone',
      'column X targets unknown field nope',
    ]);
    expect(describeMappingProblems(mapping)).toEqual([]);
  });
});
