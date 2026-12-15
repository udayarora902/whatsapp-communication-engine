import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { ContactBulkService } from '../contact-bulk.service';
import { ContactMergeService } from '../contact-merge.service';
import { ContactTimelineService } from '../contact-timeline.service';
import { ContactsQueryService } from '../contacts-query.service';
import { ContactsService } from '../contacts.service';
import {
  BulkDeleteContactsDto,
  BulkUpdateContactsDto,
  CreateContactDto,
  ListContactsQueryDto,
  MergeContactsDto,
  TimelineQueryDto,
  UpdateContactDto,
} from '../dto/contacts.dto';

@ApiTags('contacts')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/contacts')
export class ContactsController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly query: ContactsQueryService,
    private readonly bulk: ContactBulkService,
    private readonly merge: ContactMergeService,
    private readonly timeline: ContactTimelineService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListContactsQueryDto) {
    return this.query.list(organizationId, query);
  }

  @Post()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateContactDto) {
    return this.contacts.create(organizationId, dto);
  }

  @Post('bulk')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async bulkUpdate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: BulkUpdateContactsDto,
  ) {
    const result = await this.bulk.bulkUpdate(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'contact.bulk_updated',
      resourceType: 'contact',
      metadata: {
        requested: dto.ids.length,
        matched: result.matched,
        addTagIds: dto.addTagIds,
        removeTagIds: dto.removeTagIds,
        attributeKeys: dto.setAttributes ? Object.keys(dto.setAttributes) : undefined,
        optInStatus: dto.optInStatus,
      },
    });
    return result;
  }

  @Post('bulk-delete')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CONTACTS_DELETE)
  async bulkDelete(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: BulkDeleteContactsDto,
  ) {
    const result = await this.bulk.bulkDelete(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'contact.bulk_deleted',
      resourceType: 'contact',
      metadata: { ...result, ids: dto.ids },
    });
    return result;
  }

  @Post('merge')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE, PERMISSIONS.CONTACTS_DELETE)
  async mergeContacts(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: MergeContactsDto,
  ) {
    const result = await this.merge.merge(organizationId, dto.primaryId, dto.secondaryId);
    await this.audit.recordFor(principal, {
      action: 'contact.merged',
      resourceType: 'contact',
      resourceId: dto.primaryId,
      metadata: { secondaryId: dto.secondaryId, moved: result.moved },
    });
    return result;
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.getDetail(organizationId, id);
  }

  @Patch(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContactDto,
  ) {
    return this.contacts.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_DELETE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.contacts.softDelete(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'contact.deleted',
      resourceType: 'contact',
      resourceId: id,
    });
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CONTACTS_DELETE)
  async restore(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const contact = await this.contacts.restore(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'contact.restored',
      resourceType: 'contact',
      resourceId: id,
    });
    return contact;
  }

  @Get(':id/timeline')
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  getTimeline(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: TimelineQueryDto,
  ) {
    return this.timeline.timeline(organizationId, id, query);
  }
}
