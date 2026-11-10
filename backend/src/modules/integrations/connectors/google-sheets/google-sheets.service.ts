import { Injectable } from '@nestjs/common';
import { Integration, IntegrationProvider, IntegrationStatus } from '@prisma/client';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
} from '../../../../common/errors/domain.errors';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { IntegrationCredentialsService } from '../../integration-credentials.service';
import { AppendResult, GoogleSheetsConnector } from './google-sheets.connector';

export type SheetCell = string | number | boolean | null;

// Entry point for other domains (automation) that write rows. It owns decrypting the refresh
// token so callers only ever pass an Integration row.
@Injectable()
export class GoogleSheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: IntegrationCredentialsService,
    private readonly connector: GoogleSheetsConnector,
  ) {}

  async requireIntegration(organizationId: string, integrationId: string): Promise<Integration> {
    const integration = await this.prisma.integration.findFirst({
      where: {
        id: integrationId,
        organizationId,
        provider: IntegrationProvider.GOOGLE_SHEETS,
        deletedAt: null,
      },
    });
    if (!integration) {
      throw new NotFoundDomainError('Integration', integrationId);
    }
    return integration;
  }

  async appendRow(
    integration: Integration,
    spreadsheetId: string,
    sheetName: string,
    values: SheetCell[],
  ): Promise<AppendResult> {
    if (integration.provider !== IntegrationProvider.GOOGLE_SHEETS) {
      throw new InvalidStateDomainError('Integration is not a Google Sheets integration');
    }
    if (integration.status === IntegrationStatus.DISCONNECTED) {
      throw new InvalidStateDomainError('Google Sheets integration is disconnected');
    }
    return this.connector.appendValues(
      this.credentials.decrypt(integration),
      spreadsheetId,
      sheetName,
      values,
    );
  }
}
