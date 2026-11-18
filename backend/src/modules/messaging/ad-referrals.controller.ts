import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { AdReferralService } from './ad-referral.service';
import { AdReferralSummaryQueryDto } from './dto/ad-referrals.dto';

@ApiTags('messages')
@ApiBearerAuth()
@Controller('v1/messages/ad-referrals')
export class AdReferralsController {
  constructor(private readonly referrals: AdReferralService) {}

  @Get('summary')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.MESSAGES_READ)
  @ApiOperation({
    summary: 'Conversations started from Click to WhatsApp ads and posts, grouped by source',
  })
  summary(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: AdReferralSummaryQueryDto,
  ) {
    return this.referrals.summary(organizationId, query);
  }
}
