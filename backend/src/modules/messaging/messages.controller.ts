import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { Idempotent } from '../idempotency/idempotent.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ListMessagesQueryDto, SendMessageDto } from './dto/messages.dto';
import { MessagesQueryService } from './messages-query.service';
import { MessagingService } from './messaging.service';

@ApiTags('messages')
@ApiBearerAuth()
@Controller('v1/messages')
export class MessagesController {
  constructor(
    private readonly messaging: MessagingService,
    private readonly queries: MessagesQueryService,
  ) {}

  @Post()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.MESSAGES_SEND)
  @Idempotent('messages.send')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  send(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: SendMessageDto,
  ) {
    return this.messaging.enqueue({
      ...dto,
      organizationId,
      senderUserId: principal.userId,
      senderType: principal.actorType,
    });
  }

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.MESSAGES_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListMessagesQueryDto) {
    return this.queries.list(organizationId, query);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.MESSAGES_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.get(organizationId, id);
  }
}
