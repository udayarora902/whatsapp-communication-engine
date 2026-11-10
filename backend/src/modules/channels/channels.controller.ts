import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ChannelHealthService } from './channel-health.service';
import { ChannelLifecycleService } from './channel-lifecycle.service';
import { ChannelsService } from './channels.service';
import {
  CreateMetaChannelDto,
  CreateMockChannelDto,
  RotateCredentialsDto,
  UpdateChannelDto,
} from './dto/channels.dto';

@ApiTags('channels')
@ApiBearerAuth()
@Controller('v1/channels')
export class ChannelsController {
  constructor(
    private readonly channels: ChannelsService,
    private readonly health: ChannelHealthService,
    private readonly lifecycle: ChannelLifecycleService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CHANNELS_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.channels.list(organizationId);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CHANNELS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.channels.get(organizationId, id);
  }

  @Post('meta-cloud')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async createMetaCloud(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateMetaChannelDto,
  ) {
    const created = await this.channels.createMetaCloud(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'channel.created',
      resourceType: 'channel',
      resourceId: created.id,
      metadata: {
        provider: created.provider,
        phoneNumberId: dto.phoneNumberId,
        wabaId: dto.wabaId,
      },
    });
    // The health check verifies the token with Meta and moves the channel out of PENDING.
    return this.health.check(organizationId, created.id);
  }

  @Post('mock')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async createMock(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateMockChannelDto,
  ) {
    const created = await this.channels.createMock(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'channel.created',
      resourceType: 'channel',
      resourceId: created.id,
      metadata: { provider: created.provider },
    });
    return created;
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChannelDto,
  ) {
    return this.channels.update(organizationId, id, dto);
  }

  @Post(':id/disconnect')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async disconnect(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const channel = await this.lifecycle.disconnect(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'channel.disconnected',
      resourceType: 'channel',
      resourceId: id,
    });
    return channel;
  }

  @Post(':id/credentials/rotate')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async rotate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RotateCredentialsDto,
  ) {
    await this.lifecycle.rotateCredentials(organizationId, id, dto.accessToken);
    await this.audit.recordFor(principal, {
      action: 'channel.credentials_rotated',
      resourceType: 'channel',
      resourceId: id,
    });
    return this.health.check(organizationId, id);
  }

  @Post(':id/health-check')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  healthCheck(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.health.check(organizationId, id);
  }

  @Post(':id/sync-phone-numbers')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  syncPhoneNumbers(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.health.syncPhoneNumbers(organizationId, id);
  }

  @Post(':id/subscribe-webhooks')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  subscribeWebhooks(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.health.subscribeWebhooks(organizationId, id);
  }
}
