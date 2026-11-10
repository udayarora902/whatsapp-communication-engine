import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { OAuthInstallQueryDto } from './dto/integrations.dto';
import { IntegrationOAuthService } from './integration-oauth.service';

@ApiTags('integrations')
@Controller('v1/integrations/oauth')
export class IntegrationOAuthController {
  constructor(private readonly oauth: IntegrationOAuthService) {}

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
  callback(@Param('provider') provider: string, @Query() query: Record<string, unknown>) {
    const flat: Record<string, string> = {};
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === 'string') {
        flat[key] = value;
      }
    }
    if (!flat.code || !flat.state) {
      throw new ValidationDomainError('code and state are required');
    }
    return this.oauth.complete(provider, flat);
  }
}
