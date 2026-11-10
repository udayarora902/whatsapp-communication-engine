import { validateNodeConfig } from './node-config.validator';

const valid = {
  integrationId: '7b0f4f7e-4c4a-4a7e-9c1e-1b2c3d4e5f60',
  spreadsheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  sheetName: 'Leads',
  columns: ['{{contact.first_name}}', '{{contact.phone_e164}}', 'static'],
};

describe('google_sheets_append node validation', () => {
  it('accepts a complete config', () => {
    expect(validateNodeConfig({ id: 'n', type: 'google_sheets_append', config: valid })).toEqual(
      [],
    );
  });

  it('rejects bad ids, sheet names and columns', () => {
    const errors = validateNodeConfig({
      id: 'n',
      type: 'google_sheets_append',
      config: { integrationId: 'x', spreadsheetId: 'short', sheetName: 'a/b', columns: [] },
    });
    expect(errors).toEqual([
      'integrationId must be a UUID',
      'spreadsheetId must be a Google spreadsheet id',
      'sheetName is required, at most 100 characters and may not contain [ ] * ? / \\ :',
      'columns must be a non empty array of at most 50 templates',
    ]);
    expect(
      validateNodeConfig({
        id: 'n',
        type: 'google_sheets_append',
        config: { ...valid, columns: ['ok', 5] },
      }),
    ).toEqual(['columns must be strings of at most 2000 characters']);
  });
});
