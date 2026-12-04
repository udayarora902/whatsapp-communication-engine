import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { DomainError } from '../../common/errors/domain.errors';
import { OAuthInstallQueryDto } from './dto/integrations.dto';
import { IntegrationOAuthService } from './integration-oauth.service';

@ApiTags('integrations')
@Controller('v1/integrations/oauth')
export class IntegrationOAuthController {
  private readonly frontendUrl: string;

  constructor(
    private readonly oauth: IntegrationOAuthService,
    config: ConfigService,
  ) {
    this.frontendUrl = (
      config.get<string>('security.frontendUrl') ?? 'http://localhost:3001'
    ).replace(/\/+$/, '');
  }

  @Get(':provider/install')
  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  install(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('provider') provider: string,
    @Query() query: OAuthInstallQueryDto,
  ) {
    const params: Record<string, string> = {};
    if (query.shop) {
      params.shop = query.shop;
    }
    return this.oauth.installUrl(organizationId, principal, provider, params);
  }

  // The provider redirects the merchant's browser here. The state token carries the tenant, so
  // no session is required. The query is taken raw because the provider signature covers every
  // parameter, including ones a whitelisting DTO would strip.
  @Public()
  @Get(':provider/callback')
  // The merchant arrives here in a browser, so the result is a redirect back into the app rather
  // than JSON: the integration page on success, the integrations list with an error code otherwise.
  async callback(
    @Param('provider') provider: string,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const flat: Record<string, string> = {};
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === 'string') {
        flat[key] = value;
      }
    }
    if (flat.error || !flat.code || !flat.state) {
      res.redirect(
        302,
        `${this.frontendUrl}/settings/integrations?error=${flat.error ? 'OAUTH_DENIED' : 'OAUTH_INCOMPLETE'}`,
      );
      return;
    }
    try {
      const integration = await this.oauth.complete(provider, flat);
      res.redirect(302, `${this.frontendUrl}/settings/integrations/${integration.id}?connected=1`);
    } catch (error) {
      const code = error instanceof DomainError ? error.code : 'OAUTH_FAILED';
      res.redirect(
        302,
        `${this.frontendUrl}/settings/integrations?error=${encodeURIComponent(code)}`,
      );
    }
  }
}
