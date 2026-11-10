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
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateLabelDto, UpdateLabelDto } from '../dto/labels.dto';
import { LabelsService } from '../labels.service';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/conversation-labels')
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.labels.list(organizationId);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateLabelDto,
  ) {
    return this.labels.create(organizationId, dto, principal);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLabelDto,
  ) {
    return this.labels.update(organizationId, id, dto, principal);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.labels.remove(organizationId, id, principal);
  }
}
