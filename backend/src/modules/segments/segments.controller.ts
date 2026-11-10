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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  CreateSegmentDto,
  ListSegmentsQueryDto,
  PreviewSegmentDto,
  SegmentContactsQueryDto,
  UpdateSegmentDto,
} from './dto/segments.dto';
import { SegmentsService } from './segments.service';

@ApiTags('segments')
@ApiBearerAuth()
@Controller('v1/segments')
export class SegmentsController {
  constructor(
    private readonly segments: SegmentsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListSegmentsQueryDto) {
    return this.segments.list(organizationId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SEGMENTS_MANAGE)
  async create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateSegmentDto,
  ) {
    const segment = await this.segments.create(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'segment.created',
      resourceType: 'segment',
      resourceId: segment.id,
    });
    return segment;
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  preview(@CurrentOrganizationId() organizationId: string, @Body() dto: PreviewSegmentDto) {
    return this.segments.preview(organizationId, dto.rules);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  async get(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const segment = await this.segments.getById(organizationId, id);
    const count = await this.segments.cachedCount(organizationId, id);
    return { ...segment, count };
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.SEGMENTS_MANAGE)
  async update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSegmentDto,
  ) {
    const segment = await this.segments.update(organizationId, id, dto);
    await this.audit.recordFor(principal, {
      action: 'segment.updated',
      resourceType: 'segment',
      resourceId: id,
      metadata: { fields: Object.keys(dto) },
    });
    return segment;
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.SEGMENTS_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.segments.remove(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'segment.deleted',
      resourceType: 'segment',
      resourceId: id,
    });
  }

  @Get(':id/contacts')
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  contacts(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SegmentContactsQueryDto,
  ) {
    return this.segments.contacts(organizationId, id, query);
  }

  @Post(':id/refresh-count')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SEGMENTS_MANAGE)
  refreshCount(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.segments.refreshCount(organizationId, id);
  }
}
