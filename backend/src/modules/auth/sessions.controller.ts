import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { ClientInfo, CurrentUserId } from '../../common/decorators/current-principal.decorator';
import { SkipOrganizationScope } from '../../common/decorators/permissions.decorator';
import { RequestMeta } from './login-protection.service';
import { SessionsService } from './sessions.service';
import { TokenService } from './token.service';

@ApiTags('auth')
@ApiBearerAuth()
@SkipOrganizationScope()
@Controller('v1/auth/sessions')
export class SessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly tokens: TokenService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List active sign-in sessions of the current user' })
  list(@CurrentUserId() userId: string, @Req() request: Request) {
    return this.sessions.list(userId, this.currentFamily(request));
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out one session (its whole refresh token family)' })
  async revoke(
    @CurrentUserId() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.sessions.revoke(userId, id, meta);
  }

  // AuthGuard already verified the bearer token, so its claims can be read without re-verifying.
  private currentFamily(request: Request): string | undefined {
    const header = request.headers.authorization;
    return header?.startsWith('Bearer ')
      ? this.tokens.decodeAccess(header.slice(7))?.sid
      : undefined;
  }
}
