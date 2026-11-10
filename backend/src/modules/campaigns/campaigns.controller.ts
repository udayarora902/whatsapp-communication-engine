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
} from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { CampaignsService } from './campaigns.service';
import { CampaignLifecycleService } from './campaign-lifecycle.service';
import { CampaignMessageService } from './campaign-message.service';
import { CampaignStatsService } from './campaign-stats.service';
import {
  PreviewCampaignDto,
  RejectCampaignDto,
  ScheduleCampaignDto,
  TestSendCampaignDto,
} from './dto/campaign-actions.dto';
import { ListCampaignsQueryDto, ListRecipientsQueryDto } from './dto/campaign-query.dto';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';

@ApiTags('campaigns')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/campaigns')
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly lifecycle: CampaignLifecycleService,
    private readonly messages: CampaignMessageService,
    private readonly stats: CampaignStatsService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListCampaignsQueryDto) {
    return this.campaigns.list(organizationId, query);
  }

  @Post()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_WRITE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateCampaignDto,
  ) {
    return this.campaigns.create(organizationId, principal, dto);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.getById(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.campaigns.update(organizationId, principal, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_WRITE)
  remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.campaigns.remove(organizationId, principal, id);
  }

  @Get(':id/stats')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  getStats(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stats.getStats(organizationId, id);
  }

  @Get(':id/recipients')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  listRecipients(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListRecipientsQueryDto,
  ) {
    return this.campaigns.listRecipients(organizationId, id, query);
  }

  @Post(':id/preview')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  preview(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PreviewCampaignDto,
  ) {
    return this.messages.preview(organizationId, id, dto);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  testSend(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TestSendCampaignDto,
  ) {
    return this.messages.testSend(organizationId, principal, id, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_WRITE)
  submit(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.submitForApproval(organizationId, principal, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_APPROVE)
  approve(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.approve(organizationId, principal, id);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_APPROVE)
  reject(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectCampaignDto,
  ) {
    return this.lifecycle.reject(organizationId, principal, id, dto.reason);
  }

  @Post(':id/schedule')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  schedule(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleCampaignDto,
  ) {
    return this.lifecycle.schedule(organizationId, principal, id, dto);
  }

  @Post(':id/start')
  @HttpCode(200)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  start(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.start(organizationId, principal, id);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  pause(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.pause(organizationId, principal, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  resume(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.resume(organizationId, principal, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  cancel(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.cancel(organizationId, principal, id);
  }
}
