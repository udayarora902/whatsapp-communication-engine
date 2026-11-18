import { Body, Controller, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientInfo, CurrentUserId } from '../../../common/decorators/current-principal.decorator';
import { SkipOrganizationScope } from '../../../common/decorators/permissions.decorator';
import { DisableMfaDto, MfaCodeDto } from '../dto/mfa.dto';
import { RequestMeta } from '../login-protection.service';
import { TokenService } from '../token.service';
import { MfaService } from './mfa.service';
import { StepUpService } from './step-up.service';

// MFA management for the signed in user. These routes skip organization scope, so members of an
// organization that requires MFA can still enrol.
@ApiTags('auth')
@ApiBearerAuth()
@SkipOrganizationScope()
@Throttle({ default: { limit: 10, ttl: 60000 } })
@Controller('v1/auth/mfa')
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly stepUp: StepUpService,
    private readonly tokens: TokenService,
  ) {}

  @Get()
  status(@CurrentUserId() userId: string) {
    return this.mfa.status(userId);
  }

  @Post('setup')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Generate a TOTP secret; MFA stays off until it is enabled with a code',
  })
  setup(@CurrentUserId() userId: string, @ClientInfo() meta: RequestMeta) {
    return this.mfa.setup(userId, meta);
  }

  @Post('enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enable MFA with a code and receive one-time recovery codes' })
  enable(
    @CurrentUserId() userId: string,
    @Body() dto: MfaCodeDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    return this.mfa.enable(userId, dto.code, meta);
  }

  @Post('disable')
  @HttpCode(204)
  async disable(
    @CurrentUserId() userId: string,
    @Body() dto: DisableMfaDto,
    @ClientInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.mfa.disable(userId, dto, meta);
  }

  @Post('recovery-codes/regenerate')
  @HttpCode(200)
  regenerate(
    @CurrentUserId() userId: string,
    @Body() dto: MfaCodeDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    return this.mfa.regenerateRecoveryCodes(userId, dto.code, meta);
  }

  // Binds a fresh second factor to the current session for ten minutes. AuthGuard has already
  // verified the bearer token, so its claims are only decoded here to find the session id.
  @Post('step-up')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm a TOTP code to unlock platform administration for 10 minutes' })
  stepUpSession(
    @CurrentUserId() userId: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: MfaCodeDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    const sessionId = this.tokens.decodeAccess(token)?.sid;
    return this.stepUp.verify(userId, sessionId, dto.code, meta);
  }
}
