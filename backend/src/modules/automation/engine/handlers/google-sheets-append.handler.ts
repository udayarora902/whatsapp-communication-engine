import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../../common/errors/domain.errors';
import { GoogleSheetsService } from '../../../integrations/connectors/google-sheets/google-sheets.service';
import { IntegrationRetryableError } from '../../../integrations/integrations.errors';
import { GoogleSheetsAppendConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  RetryableStepError,
  TerminalStepError,
} from '../node-handler.interface';
import { renderString } from '../render';

const MAX_CELL_LENGTH = 50000;

@Injectable()
export class GoogleSheetsAppendHandler implements NodeHandler {
  readonly type = 'google_sheets_append' as const;

  constructor(private readonly sheets: GoogleSheetsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as GoogleSheetsAppendConfig;
    // The integration is always looked up inside the execution organization, so a workflow can
    // never write through another tenant's Google account.
    const integration = await this.sheets.requireIntegration(
      ctx.execution.organizationId,
      config.integrationId,
    );
    // Google caps a cell at 50000 characters; longer values are truncated rather than failing.
    const values = config.columns.map((column) =>
      renderString(column, ctx.evaluation).slice(0, MAX_CELL_LENGTH),
    );
    try {
      const result = await this.sheets.appendRow(
        integration,
        config.spreadsheetId,
        config.sheetName,
        values,
      );
      return {
        output: {
          spreadsheetId: config.spreadsheetId,
          sheetName: config.sheetName,
          updatedRange: result.updatedRange ?? null,
          updatedRows: result.updatedRows,
        },
      };
    } catch (error) {
      if (error instanceof IntegrationRetryableError) {
        throw new RetryableStepError(error.message, 'GOOGLE_SHEETS_UNAVAILABLE');
      }
      if (error instanceof DomainError) {
        throw new TerminalStepError(error.message, error.code);
      }
      throw error;
    }
  }
}
