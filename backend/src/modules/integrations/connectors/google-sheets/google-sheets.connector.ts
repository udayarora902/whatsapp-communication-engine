import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import { ValidationDomainError } from '../../../../common/errors/domain.errors';
import {
  IntegrationCredentialsInvalidError,
  IntegrationRetryableError,
} from '../../integrations.errors';
import {
  ConnectorAuthType,
  ConnectorConfig,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  IntegrationConnector,
  NormalizedIntegrationEvent,
  OAuthCallbackInput,
  OAuthResult,
} from '../connector.interface';
import { emailFromIdToken, GOOGLE_SHEETS_SCOPES, GoogleOAuthClient } from './google-oauth.client';

export const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{10,200}$/;

export interface AppendResult {
  updatedRange?: string;
  updatedRows: number;
}

export function assertSpreadsheetId(value: string | undefined): string {
  if (!value || !SPREADSHEET_ID.test(value)) {
    throw new ValidationDomainError('spreadsheetId is invalid');
  }
  return value;
}

// A1 notation needs the sheet name quoted, with embedded single quotes doubled.
export function sheetRange(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'!A1`;
}

// Google Sheets over the REST API v4. Credentials hold only the encrypted refresh token; access
// tokens are fetched and cached by GoogleOAuthClient.
@Injectable()
export class GoogleSheetsConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.GOOGLE_SHEETS;
  readonly authType: ConnectorAuthType = 'oauth';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['oauth'];
  readonly supportsWebhooks = false;

  constructor(
    private readonly http: HttpClientService,
    private readonly oauth: GoogleOAuthClient,
  ) {}

  getInstallUrl(state: string): string {
    return this.oauth.installUrl(state);
  }

  async completeOAuth(input: OAuthCallbackInput): Promise<OAuthResult> {
    const tokens = await this.oauth.exchangeCode(input.code);
    const email = emailFromIdToken(tokens.id_token);
    const externalAccountId =
      email ??
      `google-${createHash('sha256').update(tokens.refresh_token).digest('hex').slice(0, 16)}`;
    return {
      credentials: { refreshToken: tokens.refresh_token },
      externalAccountId,
      config: { scope: tokens.scope ?? GOOGLE_SHEETS_SCOPES.join(' '), email },
    };
  }

  async validateCredentials(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<CredentialValidationResult> {
    if (!credentials.refreshToken) {
      return { ok: false, error: 'refreshToken is required' };
    }
    try {
      const spreadsheetId =
        typeof config.spreadsheetId === 'string' ? config.spreadsheetId : undefined;
      if (!spreadsheetId) {
        await this.oauth.accessToken(credentials.refreshToken);
        return { ok: true, details: { tokenRefreshed: true } };
      }
      const metadata = await this.spreadsheetMetadata(credentials, spreadsheetId);
      return { ok: true, details: metadata };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  async spreadsheetMetadata(
    credentials: ConnectorCredentials,
    spreadsheetId: string,
  ): Promise<{ title?: string; sheets: string[] }> {
    const id = assertSpreadsheetId(spreadsheetId);
    const url = `${SHEETS_API}/${id}?fields=spreadsheetId,properties.title,sheets.properties.title`;
    const response = await this.authorized<{
      properties?: { title?: string };
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(credentials, url, { method: 'GET' });
    return {
      title: response.properties?.title,
      sheets: (response.sheets ?? [])
        .map((s) => s.properties?.title)
        .filter((t): t is string => typeof t === 'string'),
    };
  }

  async appendValues(
    credentials: ConnectorCredentials,
    spreadsheetId: string,
    sheetName: string,
    values: Array<string | number | boolean | null>,
  ): Promise<AppendResult> {
    const id = assertSpreadsheetId(spreadsheetId);
    const range = encodeURIComponent(sheetRange(sheetName));
    const url =
      `${SHEETS_API}/${id}/values/${range}:append` +
      '?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS';
    const body = await this.authorized<{
      updates?: { updatedRange?: string; updatedRows?: number };
    }>(credentials, url, { method: 'POST', body: { majorDimension: 'ROWS', values: [values] } });
    return {
      updatedRange: body.updates?.updatedRange,
      updatedRows: body.updates?.updatedRows ?? 0,
    };
  }

  verifyWebhook(): boolean {
    return false;
  }

  parseWebhook(): NormalizedIntegrationEvent[] {
    return [];
  }

  async healthCheck(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials, config);
    return { healthy: result.ok, details: result.details, error: result.error };
  }

  // One retry with a fresh token when Google answers 401, which happens when a cached token was
  // revoked early. Server errors are retryable for the caller, client errors are terminal.
  private async authorized<T>(
    credentials: ConnectorCredentials,
    url: string,
    options: { method: 'GET' | 'POST'; body?: unknown },
  ): Promise<T> {
    const refreshToken = credentials.refreshToken;
    if (!refreshToken) {
      throw new IntegrationCredentialsInvalidError(
        'Google Sheets integration has no refresh token',
      );
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.oauth.accessToken(refreshToken);
      const response = await this.http.requestJson<T>(url, {
        method: options.method,
        headers: { authorization: `Bearer ${token}` },
        body: options.body,
        timeoutMs: 15000,
        retries: 1,
      });
      if (response.status === 401 && attempt === 0) {
        await this.oauth.forgetAccessToken(refreshToken);
        continue;
      }
      if (response.status >= 500 || response.status === 429) {
        throw new IntegrationRetryableError(`Google Sheets responded with ${response.status}`);
      }
      if (response.status >= 300) {
        throw new IntegrationCredentialsInvalidError('Google Sheets rejected the request', {
          status: response.status,
        });
      }
      return response.body;
    }
    throw new IntegrationCredentialsInvalidError('Google Sheets access token was rejected');
  }
}
