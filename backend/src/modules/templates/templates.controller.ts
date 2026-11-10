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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { CreateTemplateDto, ListTemplatesQueryDto, SyncTemplatesDto } from './dto/templates.dto';
import { TemplatesService } from './templates.service';

@ApiTags('templates')
@ApiBearerAuth()
@Controller('v1/templates')
export class TemplatesController {
  constructor(
    private readonly templates: TemplatesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListTemplatesQueryDto) {
    return this.templates.list(organizationId, query);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(organizationId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  async create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateTemplateDto,
  ) {
    const template = await this.templates.create(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'template.created',
      resourceType: 'template',
      resourceId: template.id,
      metadata: {
        name: dto.name,
        language: dto.language,
        category: dto.category,
        status: template.status,
      },
    });
    return template;
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  submit(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.submit(organizationId, id);
  }

  @Post('sync')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  sync(@CurrentOrganizationId() organizationId: string, @Body() dto: SyncTemplatesDto) {
    return this.templates.sync(organizationId, dto.channelId);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.templates.remove(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'template.deleted',
      resourceType: 'template',
      resourceId: id,
    });
  }
}
