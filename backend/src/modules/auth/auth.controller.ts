import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientInfo, CurrentUserId } from '../../common/decorators/current-principal.decorator';
import { SkipOrganizationScope } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { UsersService } from '../users/users.service';
import { AccountService } from './account.service';
import { AuthService, ClientMeta } from './auth.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  GoogleAuthDto,
  LoginDto,
  MfaLoginDto,
  RefreshDto,
  RegisterDto,
  ResendVerificationDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  private readonly exposeDevTokens: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
    private readonly users: UsersService,
    config: ConfigService,
  ) {
    this.exposeDevTokens = config.get<boolean>('security.exposeDevTokens') === true;
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('register')
  @ApiOperation({ summary: 'Register a new user and optionally an organization' })
  register(@Body() dto: RegisterDto, @ClientInfo() meta: ClientMeta) {
    return this.auth.register(dto, meta);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Password login; returns an MFA challenge when MFA is enabled' })
  login(@Body() dto: LoginDto, @ClientInfo() meta: ClientMeta) {
    return this.auth.login(dto, meta);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login/mfa')
  @HttpCode(200)
  @ApiOperation({ summary: 'Complete an MFA login with a TOTP or recovery code' })
  loginMfa(@Body() dto: MfaLoginDto, @ClientInfo() meta: ClientMeta) {
    return this.auth.loginWithMfa(dto, meta);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('google')
  @HttpCode(200)
  google(@Body() dto: GoogleAuthDto, @ClientInfo() meta: ClientMeta) {
    return this.auth.loginWithGoogle(dto, meta);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto, @ClientInfo() meta: ClientMeta) {
    return this.auth.refresh(dto.refreshToken, meta);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @ApiBearerAuth()
  @SkipOrganizationScope()
  @Post('logout-all')
  @HttpCode(200)
  async logoutAll(@CurrentUserId() userId: string, @ClientInfo() meta: ClientMeta) {
    const revoked = await this.auth.logoutEverywhere(userId, meta);
    return { revokedSessions: revoked };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('verify-email')
  @HttpCode(204)
  async verifyEmail(@Body() dto: VerifyEmailDto, @ClientInfo() meta: ClientMeta): Promise<void> {
    await this.account.verifyEmail(dto.token, meta);
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Post('verify-email/resend')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a new verification email if the account exists and is unverified',
  })
  async resendVerification(@Body() dto: ResendVerificationDto, @ClientInfo() meta: ClientMeta) {
    const token = await this.account.resendVerification(dto.email, meta);
    return {
      accepted: true,
      ...(this.exposeDevTokens && token ? { emailVerificationToken: token } : {}),
    };
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(@Body() dto: ForgotPasswordDto, @ClientInfo() meta: ClientMeta) {
    const token = await this.account.requestPasswordReset(dto.email, meta);
    return { accepted: true, ...(this.exposeDevTokens && token ? { resetToken: token } : {}) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @ClientInfo() meta: ClientMeta,
  ): Promise<void> {
    await this.account.resetPassword(dto.token, dto.password, meta);
  }

  @ApiBearerAuth()
  @SkipOrganizationScope()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @CurrentUserId() userId: string,
    @Body() dto: ChangePasswordDto,
    @ClientInfo() meta: ClientMeta,
  ): Promise<void> {
    await this.account.changePassword(userId, dto.currentPassword, dto.newPassword, meta);
  }

  @ApiBearerAuth()
  @SkipOrganizationScope()
  @Get('me')
  me(@CurrentUserId() userId: string) {
    return this.users.getProfile(userId);
  }
}
