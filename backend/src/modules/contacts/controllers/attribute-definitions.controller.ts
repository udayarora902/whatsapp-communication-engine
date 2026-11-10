import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { ForbiddenDomainError } from '../../../common/errors/domain.errors';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { AuthorizationService } from '../../rbac/authorization.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { ContactAttributesService } from '../contact-attributes.service';
import {
  CreateAttributeDefinitionDto,
  UpdateAttributeDefinitionDto,
} from '../dto/attribute-definitions.dto';

const MANAGE_PERMISSIONS = [PERMISSIONS.SEGMENTS_MANAGE, PERMISSIONS.CONTACTS_WRITE];

@ApiTags('contact-attributes')
@ApiBearerAuth()
@Controller('v1/contact-attributes')
export class AttributeDefinitionsController {
  constructor(
    private readonly definitions: ContactAttributesService,
    private readonly authorization: AuthorizationService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.definitions.list(organizationId);
  }

  @Post()
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateAttributeDefinitionDto,
  ) {
    this.assertCanManage(principal);
    return this.definitions.create(organizationId, dto);
  }

  @Patch(':id')
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttributeDefinitionDto,
  ) {
    this.assertCanManage(principal);
    return this.definitions.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    this.assertCanManage(principal);
    await this.definitions.remove(organizationId, id);
  }

  // Either permission is enough, which the all-of RequirePermissions decorator cannot express.
  private assertCanManage(principal: AuthPrincipal): void {
    if (!this.authorization.hasAny(principal, MANAGE_PERMISSIONS)) {
      throw new ForbiddenDomainError(`Missing permission: ${MANAGE_PERMISSIONS.join(' or ')}`);
    }
  }
}
