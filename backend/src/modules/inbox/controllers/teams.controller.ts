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
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateTeamDto, TeamLeadDto, TeamMemberDto, UpdateTeamDto } from '../dto/teams.dto';
import { TeamsService } from '../teams.service';

@ApiTags('teams')
@ApiBearerAuth()
@Controller('v1/teams')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.teams.list(organizationId);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.teams.get(organizationId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teams.create(organizationId, dto, principal);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.teams.update(organizationId, id, dto, principal);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.teams.remove(organizationId, id, principal);
  }

  @Post(':id/members')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  addMember(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TeamMemberDto,
  ) {
    return this.teams.addMember(organizationId, id, dto, principal);
  }

  @Delete(':id/members/:userId')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  removeMember(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.teams.removeMember(organizationId, id, userId, principal);
  }

  @Put(':id/lead')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  setLead(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TeamLeadDto,
  ) {
    return this.teams.setLead(organizationId, id, dto.userId, principal);
  }
}
