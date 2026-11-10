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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import {
  CreateSavedReplyDto,
  RenderSavedReplyQueryDto,
  UpdateSavedReplyDto,
} from '../dto/saved-replies.dto';
import { SavedRepliesService } from '../saved-replies.service';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/saved-replies')
export class SavedRepliesController {
  constructor(private readonly savedReplies: SavedRepliesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.savedReplies.list(organizationId);
  }

  @Get(':id/render')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  render(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RenderSavedReplyQueryDto,
  ) {
    return this.savedReplies.render(organizationId, id, query.conversationId, principal);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.savedReplies.get(organizationId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateSavedReplyDto,
  ) {
    return this.savedReplies.create(organizationId, dto, principal);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSavedReplyDto,
  ) {
    return this.savedReplies.update(organizationId, id, dto, principal);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.savedReplies.remove(organizationId, id, principal);
  }
}
