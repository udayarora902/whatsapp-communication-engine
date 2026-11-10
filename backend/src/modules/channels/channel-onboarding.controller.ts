import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ChannelHealthService } from './channel-health.service';
import { CreateEvolutionChannelDto, EmbeddedSignupDto } from './dto/channel-onboarding.dto';
import { EmbeddedSignupService } from './embedded-signup.service';
import { EvolutionChannelsService } from './evolution-channels.service';

// Guided onboarding flows: Meta Embedded Signup and unofficial Evolution QR pairing. Manual
// creation and lifecycle actions stay in ChannelsController.
@ApiTags('channels')
@ApiBearerAuth()
@Controller('v1/channels')
export class ChannelOnboardingController {
  constructor(
    private readonly signup: EmbeddedSignupService,
    private readonly evolution: EvolutionChannelsService,
    private readonly health: ChannelHealthService,
    private readonly audit: AuditService,
  ) {}

  @Get('meta-cloud/embedded-signup/config')
  @RequirePermissions(PERMISSIONS.CHANNELS_READ)
  @ApiOperation({ summary: 'Facebook JS SDK settings for launching Embedded Signup' })
  signupConfig() {
    return this.signup.getConfig();
  }

  @Post('meta-cloud/embedded-signup')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  @ApiOperation({ summary: 'Complete Embedded Signup with the code returned by the SDK' })
  async embeddedSignup(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: EmbeddedSignupDto,
  ) {
    const result = await this.signup.complete(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'channel.created',
      resourceType: 'channel',
      resourceId: result.channel.id,
      metadata: {
        provider: result.channel.provider,
        onboarding: 'embedded_signup',
        wabaId: result.wabaId,
        phoneNumberId: result.phoneNumberId,
        webhookSubscribed: result.webhookSubscribed,
      },
    });
    return this.health.check(organizationId, result.channel.id);
  }

  @Post('evolution')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  @ApiOperation({ summary: 'Create an unofficial Evolution channel (feature flagged)' })
  async createEvolution(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateEvolutionChannelDto,
  ) {
    const created = await this.evolution.create(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'channel.created',
      resourceType: 'channel',
      resourceId: created.channel.id,
      metadata: { provider: created.channel.provider, unofficial: true, riskAcknowledged: true },
    });
    return { ...created.channel, qr: created.qr };
  }

  @Get(':id/qr')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  @ApiOperation({ summary: 'Current pairing QR code for an Evolution channel' })
  qr(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.evolution.qr(organizationId, id);
  }
}
