import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Redirect,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { ClientInfo, CurrentUserId } from '../../../common/decorators/current-principal.decorator';
import { SkipOrganizationScope } from '../../../common/decorators/permissions.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { RequestMeta } from '../../auth/login-protection.service';
import { TokenService } from '../../auth/token.service';
import { SamlLogoutService } from './saml-logout.service';

@ApiTags('sso')
@Controller('v1/auth/sso/saml')
export class SamlLogoutController {
  constructor(
    private readonly logout: SamlLogoutService,
    private readonly tokens: TokenService,
  ) {}

  @Post(':connectionId/logout')
  @HttpCode(200)
  @ApiBearerAuth()
  @SkipOrganizationScope()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary:
      'Sign out of this session and, when the IdP supports it, get the single logout redirect URL',
  })
  start(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @CurrentUserId() userId: string,
    @Req() request: Request,
    @ClientInfo() meta: RequestMeta,
  ) {
    // AuthGuard already verified the bearer token, so its session claim can be read directly.
    const header = request.headers.authorization;
    const familyId = header?.startsWith('Bearer ')
      ? this.tokens.decodeAccess(header.slice(7))?.sid
      : undefined;
    return this.logout.start(connectionId, userId, familyId, meta);
  }

  @Post(':connectionId/slo')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Redirect()
  @ApiOperation({ summary: 'SingleLogoutService endpoint receiving the IdP LogoutResponse' })
  async slo(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<{ url: string; statusCode: number }> {
    return { url: await this.logout.complete(connectionId, body ?? {}), statusCode: 302 };
  }
}
