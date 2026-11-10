import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { AuditService } from '../../audit/audit.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { ContactImportsService } from '../contact-imports.service';
import { ContactsExportService } from '../contacts-export.service';
import { ListContactsQueryDto } from '../dto/contacts.dto';
import { IMPORT_MAX_FILE_BYTES, ListImportsQueryDto, UploadedCsvFile } from '../dto/imports.dto';

// Registered before ContactsController so /contacts/imports and /contacts/export are matched
// literally instead of being parsed as a contact id.
@ApiTags('contacts')
@ApiBearerAuth()
@Controller('v1/contacts')
export class ContactImportsController {
  constructor(
    private readonly imports: ContactImportsService,
    private readonly exports: ContactsExportService,
    private readonly audit: AuditService,
  ) {}

  @Post('imports')
  @RequirePermissions(PERMISSIONS.CONTACTS_IMPORT)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        mapping: { type: 'string', description: 'JSON encoded ImportMappingDto' },
      },
    },
  })
  async createImport(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @UploadedFile() file: UploadedCsvFile | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const mapping = await this.imports.parseMapping(body.mapping);
    const record = await this.imports.create(organizationId, principal.userId, file, mapping);
    await this.audit.recordFor(principal, {
      action: 'contact.import_requested',
      resourceType: 'contact_import',
      resourceId: record.id,
      metadata: {
        filename: file?.originalname,
        size: file?.size,
        updateExisting: mapping.updateExisting ?? false,
      },
    });
    return record;
  }

  @Get('imports')
  @RequirePermissions(PERMISSIONS.CONTACTS_IMPORT)
  listImports(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: ListImportsQueryDto,
  ) {
    return this.imports.list(organizationId, query);
  }

  @Get('imports/:importId')
  @RequirePermissions(PERMISSIONS.CONTACTS_IMPORT)
  getImport(
    @CurrentOrganizationId() organizationId: string,
    @Param('importId', ParseUUIDPipe) importId: string,
  ) {
    return this.imports.getById(organizationId, importId);
  }

  @Get('export')
  @RequirePermissions(PERMISSIONS.CONTACTS_EXPORT)
  async exportCsv(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: ListContactsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const rows = await this.exports.streamCsv(organizationId, query, res);
    await this.audit.recordFor(principal, {
      action: 'contact.exported',
      resourceType: 'contact',
      metadata: {
        rows,
        filters: { search: query.search, tagIds: query.tagIds, optInStatus: query.optInStatus },
      },
    });
  }
}
