import { validate as isUuid } from 'uuid';

export const GOOGLE_SHEETS_MAX_COLUMNS = 50;
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{10,200}$/;

// Sheet names may contain most characters, but not the ones Google rejects in tab titles.
const INVALID_SHEET_NAME = /[[\]*?/\\:]/;

export function validateGoogleSheetsAppend(config: Record<string, unknown>, errors: string[]) {
  if (typeof config.integrationId !== 'string' || !isUuid(config.integrationId)) {
    errors.push('integrationId must be a UUID');
  }
  if (typeof config.spreadsheetId !== 'string' || !SPREADSHEET_ID.test(config.spreadsheetId)) {
    errors.push('spreadsheetId must be a Google spreadsheet id');
  }
  const sheetName = config.sheetName;
  if (
    typeof sheetName !== 'string' ||
    sheetName.trim().length === 0 ||
    sheetName.length > 100 ||
    INVALID_SHEET_NAME.test(sheetName)
  ) {
    errors.push('sheetName is required, at most 100 characters and may not contain [ ] * ? / \\ :');
  }
  const columns = config.columns;
  if (
    !Array.isArray(columns) ||
    columns.length === 0 ||
    columns.length > GOOGLE_SHEETS_MAX_COLUMNS
  ) {
    errors.push(
      `columns must be a non empty array of at most ${GOOGLE_SHEETS_MAX_COLUMNS} templates`,
    );
  } else if (columns.some((c) => typeof c !== 'string' || c.length > 2000)) {
    errors.push('columns must be strings of at most 2000 characters');
  }
}
