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
import { AutoRepliesService } from '../auto-replies.service';
import {
  CreateAutoReplyDto,
  ListAutoRepliesQueryDto,
  TestAutoReplyDto,
  UpdateAutoReplyDto,
} from '../dto/auto-replies.dto';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/inbox/auto-replies')
export class AutoRepliesController {
  constructor(private readonly autoReplies: AutoRepliesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListAutoRepliesQueryDto) {
    return this.autoReplies.list(organizationId, query);
  }

  @Post('test')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  test(@CurrentOrganizationId() organizationId: string, @Body() dto: TestAutoReplyDto) {
    return this.autoReplies.test(organizationId, dto);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.autoReplies.get(organizationId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateAutoReplyDto,
  ) {
    return this.autoReplies.create(organizationId, dto, principal);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAutoReplyDto,
  ) {
    return this.autoReplies.update(organizationId, id, dto, principal);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.autoReplies.remove(organizationId, id, principal);
  }
}
