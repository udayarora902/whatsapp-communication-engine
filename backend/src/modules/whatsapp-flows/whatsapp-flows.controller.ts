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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  CreateWhatsAppFlowDto,
  FlowResponsesExportQueryDto,
  FlowResponsesQueryDto,
  ListWhatsAppFlowsQueryDto,
  UpdateWhatsAppFlowDto,
} from './dto/whatsapp-flows.dto';
import { FlowResponsesService } from './flow-responses.service';
import { WhatsAppFlowsMetaService } from './whatsapp-flows-meta.service';
import { WhatsAppFlowsService } from './whatsapp-flows.service';

@ApiTags('whatsapp-flows')
@ApiBearerAuth()
@Controller('v1/whatsapp-flows')
export class WhatsAppFlowsController {
  constructor(
    private readonly flows: WhatsAppFlowsService,
    private readonly meta: WhatsAppFlowsMetaService,
    private readonly responses: FlowResponsesService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Create a draft WhatsApp Flow' })
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateWhatsAppFlowDto) {
    return this.flows.create(organizationId, dto);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListWhatsAppFlowsQueryDto) {
    return this.flows.list(organizationId, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.get(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWhatsAppFlowDto,
  ) {
    return this.flows.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const flow = await this.flows.remove(organizationId, id);
    await this.record(principal, 'whatsapp_flow.deleted', id, { metaFlowId: flow.metaFlowId });
  }

  @Post(':id/sync')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Create or update the flow at Meta and refresh validation errors' })
  sync(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.meta.sync(organizationId, id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  async publish(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.meta.publish(organizationId, id);
    await this.record(principal, 'whatsapp_flow.published', id, {
      metaFlowId: result.flow.metaFlowId,
    });
    return result;
  }

  @Post(':id/deprecate')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  async deprecate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const flow = await this.meta.deprecate(organizationId, id);
    await this.record(principal, 'whatsapp_flow.deprecated', id, { metaFlowId: flow.metaFlowId });
    return flow;
  }

  @Get(':id/preview')
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  preview(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.meta.preview(organizationId, id);
  }

  @Get(':id/responses')
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  responsesList(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FlowResponsesQueryDto,
  ) {
    return this.responses.list(organizationId, id, query);
  }

  @Get(':id/responses/export')
  @RequirePermissions(PERMISSIONS.TEMPLATES_READ)
  @ApiOperation({ summary: 'Download flow responses as CSV' })
  async responsesExport(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FlowResponsesExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, content } = await this.responses.exportCsv(organizationId, id, query);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    res.status(200).send(content);
  }

  private record(
    principal: AuthPrincipal,
    action: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.recordFor(principal, {
      action,
      resourceType: 'whatsapp_flow',
      resourceId,
      metadata,
    });
  }
}
