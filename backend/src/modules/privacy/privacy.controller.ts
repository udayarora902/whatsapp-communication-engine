import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ListPrivacyRequestsQueryDto } from './dto/privacy.dto';
import { PrivacyRequestsService } from './privacy-requests.service';

@ApiTags('privacy')
@ApiBearerAuth()
@Controller('v1/privacy')
export class PrivacyController {
  constructor(private readonly requests: PrivacyRequestsService) {}

  @Post('contacts/:id/export')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(PERMISSIONS.CONTACTS_EXPORT)
  @ApiOperation({ summary: 'Request a JSON archive of everything stored about a contact' })
  export(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) contactId: string,
  ) {
    return this.requests.requestExport(principal, organizationId, contactId);
  }

  @Post('contacts/:id/erase')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(PERMISSIONS.CONTACTS_DELETE, PERMISSIONS.ORG_SECURITY_MANAGE)
  @ApiOperation({ summary: 'Irreversibly anonymize a contact and redact their messages' })
  erase(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) contactId: string,
  ) {
    return this.requests.requestErasure(principal, organizationId, contactId);
  }

  @Get('requests')
  @RequirePermissions(PERMISSIONS.CONTACTS_EXPORT)
  list(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: ListPrivacyRequestsQueryDto,
  ) {
    return this.requests.list(organizationId, query);
  }

  @Get('requests/:id')
  @RequirePermissions(PERMISSIONS.CONTACTS_EXPORT)
  @ApiOperation({ summary: 'Request status, with a short lived download url for finished exports' })
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.get(organizationId, id);
  }
}
