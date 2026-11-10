import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { ConversationRepliesService } from '../conversation-replies.service';
import { ConversationStatusService } from '../conversation-status.service';
import { ConversationsQueryService } from '../conversations-query.service';
import { ConversationsService } from '../conversations.service';
import {
  AiHandlingDto,
  AssignConversationDto,
  CursorQueryDto,
  HandoverDto,
  ListConversationsQueryDto,
  UpdateConversationDto,
} from '../dto/conversations.dto';
import { ReplyDto } from '../dto/reply.dto';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/conversations')
export class ConversationsController {
  constructor(
    private readonly queries: ConversationsQueryService,
    private readonly conversations: ConversationsService,
    private readonly status: ConversationStatusService,
    private readonly replies: ConversationRepliesService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  @ApiOperation({ summary: 'List conversations with filters and cursor pagination' })
  list(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: ListConversationsQueryDto,
  ) {
    return this.queries.list(organizationId, query, principal);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  get(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.queries.get(organizationId, id, principal);
  }

  @Get(':id/messages')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  messages(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorQueryDto,
  ) {
    return this.queries.listMessages(organizationId, id, query, principal);
  }

  @Post(':id/messages')
  @RequirePermissions(PERMISSIONS.INBOX_WRITE)
  @ApiOperation({ summary: 'Reply to a conversation as the current agent' })
  reply(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyDto,
  ) {
    return this.replies.reply(organizationId, id, dto, principal);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_WRITE)
  markRead(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.status.markRead(organizationId, id, principal);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INBOX_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.status.update(organizationId, id, dto, principal);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_ASSIGN)
  assign(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignConversationDto,
  ) {
    const common = {
      assignedById: principal.userId,
      reason: dto.reason,
      expectedVersion: dto.expectedVersion,
      principal,
    };
    if (!dto.assigneeId && dto.teamId) {
      return this.conversations.assignToTeam(organizationId, id, dto.teamId, common);
    }
    return this.conversations.assign(organizationId, id, {
      ...common,
      assigneeId: dto.assigneeId ?? null,
      teamId: dto.teamId ?? null,
    });
  }

  @Post(':id/handover')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_WRITE)
  @ApiOperation({ summary: 'Take the conversation away from AI and route it to a human' })
  handover(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverDto,
  ) {
    const reason = dto.reason ?? `requested by ${principal.userId ?? 'api'}`;
    return this.conversations.requestHumanHandover(organizationId, id, reason);
  }

  @Post(':id/ai')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INBOX_WRITE)
  setAi(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiHandlingDto,
  ) {
    return this.status.setAiHandling(organizationId, id, dto, principal);
  }
}
