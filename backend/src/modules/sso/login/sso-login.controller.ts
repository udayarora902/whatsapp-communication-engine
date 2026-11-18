import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientInfo } from '../../../common/decorators/current-principal.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { DomainError } from '../../../common/errors/domain.errors';
import { RequestMeta } from '../../auth/login-protection.service';
import { SsoPolicyService } from '../../auth/sso-policy.service';
import { SsoDirectoryService } from '../directory/sso-directory.service';
import { SsoEmailQueryDto, SsoExchangeDto } from '../dto/sso-login.dto';
import { OidcLoginService } from '../oidc/oidc-login.service';
import { SamlLoginService } from '../saml/saml-login.service';
import { ssoErrors } from '../sso.errors';
import { SsoSessionService } from './sso-session.service';

interface RedirectResult {
  url: string;
  statusCode: number;
}

function firstString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined;
}

// Browser facing SSO endpoints. IdP callbacks always end in a redirect to the frontend, with a
// one time code on success or an error code on failure, never with tokens in the URL. Callback
// query and form bodies are read loosely because providers add parameters of their own.
@ApiTags('sso')
@Public()
@Controller('v1/auth/sso')
export class SsoLoginController {
  private readonly logger = new Logger(SsoLoginController.name);

  constructor(
    private readonly directory: SsoDirectoryService,
    private readonly policy: SsoPolicyService,
    private readonly oidc: OidcLoginService,
    private readonly saml: SamlLoginService,
    private readonly sessions: SsoSessionService,
  ) {}

  @Get('discover')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Whether the email domain uses SSO and whether it is enforced' })
  discover(@Query() query: SsoEmailQueryDto) {
    return this.policy.discover(query.email);
  }

  @Get('start')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Start SSO; keep the returned state for the code exchange' })
  async start(@Query() query: SsoEmailQueryDto) {
    const found = await this.directory.findForEmail(query.email);
    if (!found) {
      throw ssoErrors.notConfigured();
    }
    return found.config.protocol === 'OIDC'
      ? this.oidc.start(found, query.email.toLowerCase())
      : this.saml.start(found);
  }

  @Get('oidc/callback')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Redirect()
  async oidcCallback(
    @Query() query: Record<string, unknown>,
    @ClientInfo() meta: RequestMeta,
  ): Promise<RedirectResult> {
    try {
      const identity = await this.oidc.callback({
        code: firstString(query.code),
        state: firstString(query.state),
        error: firstString(query.error),
      });
      return { url: await this.sessions.finish(identity, meta), statusCode: 302 };
    } catch (error) {
      return { url: await this.fail(error, meta, { protocol: 'OIDC' }), statusCode: 302 };
    }
  }

  @Get('saml/:connectionId/metadata')
  @Header('content-type', 'application/samlmetadata+xml; charset=utf-8')
  metadata(@Param('connectionId', ParseUUIDPipe) connectionId: string): Promise<string> {
    return this.saml.metadata(connectionId);
  }

  @Post('saml/:connectionId/acs')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Redirect()
  async acs(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: Record<string, unknown>,
    @ClientInfo() meta: RequestMeta,
  ): Promise<RedirectResult> {
    try {
      const identity = await this.saml.acs(connectionId, body ?? {});
      return { url: await this.sessions.finish(identity, meta), statusCode: 302 };
    } catch (error) {
      const url = await this.fail(error, meta, { protocol: 'SAML', connectionId });
      return { url, statusCode: 302 };
    }
  }

  @Post('exchange')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Exchange the one time code and state for the login result' })
  exchange(@Body() dto: SsoExchangeDto) {
    return this.sessions.exchange(dto.code, dto.state);
  }

  private fail(
    error: unknown,
    meta: RequestMeta,
    context: { protocol: string; connectionId?: string },
  ): Promise<string> {
    const code = error instanceof DomainError ? error.code : 'SSO_FAILED';
    if (!(error instanceof DomainError)) {
      this.logger.error(`SSO ${context.protocol} login failed: ${(error as Error).message}`);
    }
    return this.sessions.failureRedirect(code, meta, context);
  }
}
