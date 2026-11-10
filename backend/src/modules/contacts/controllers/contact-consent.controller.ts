import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { AuditService } from '../../audit/audit.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { ConsentService } from '../consent.service';
import { ContactsService } from '../contacts.service';
import { AddSuppressionDto, ConsentChangeDto, ListSuppressionsQueryDto } from '../dto/consent.dto';
import { SuppressionService } from '../suppression.service';

// Suppression routes are registered before the parameterised contact routes so that
// /contacts/suppressions is never parsed as a contact id.
@ApiTags('contacts')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/contacts')
export class ContactConsentController {
  constructor(
    private readonly consent: ConsentService,
    private readonly suppression: SuppressionService,
    private readonly contacts: ContactsService,
    private readonly audit: AuditService,
  ) {}

  @Get('suppressions')
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  listSuppressions(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: ListSuppressionsQueryDto,
  ) {
    return this.suppression.list(organizationId, query);
  }

  @Post('suppressions')
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async addSuppression(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: AddSuppressionDto,
  ) {
    const country = await this.contacts.organizationCountry(organizationId);
    const entry = await this.suppression.add(
      organizationId,
      dto.phone,
      dto.reason ?? 'manual',
      country,
    );
    await this.audit.recordFor(principal, {
      action: 'suppression.added',
      resourceType: 'suppression_entry',
      resourceId: entry.id,
      metadata: { reason: entry.reason },
    });
    return entry;
  }

  @Delete('suppressions/:id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async removeSuppression(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.suppression.remove(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'suppression.removed',
      resourceType: 'suppression_entry',
      resourceId: id,
    });
  }

  @Post(':id/opt-in')
  @HttpCode(200)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  optIn(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConsentChangeDto,
  ) {
    return this.consent.optIn(organizationId, id, {
      source: dto.source,
      evidence: { ...dto.evidence, actorId: principal.apiKeyId ?? principal.userId },
    });
  }

  @Post(':id/opt-out')
  @HttpCode(200)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  optOut(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConsentChangeDto,
  ) {
    return this.consent.optOut(organizationId, id, {
      source: dto.source,
      evidence: { ...dto.evidence, actorId: principal.apiKeyId ?? principal.userId },
    });
  }

  @Get(':id/consents')
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  async listConsents(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.contacts.getById(organizationId, id);
    return this.consent.listConsents(organizationId, id);
  }
}
