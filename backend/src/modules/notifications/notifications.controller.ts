import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentUserId,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  ListNotificationsQueryDto,
  UpdateNotificationPreferencesDto,
} from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';
import { NotificationPreferencesService } from './preferences/notification-preferences.service';

// Every member sees their own notifications plus organization wide ones; no extra permission needed.
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('v1/notifications')
@RequirePermissions(PERMISSIONS.ORG_READ)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly preferences: NotificationPreferencesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List my notifications (personal and organization wide)' })
  list(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
    @Query() query: ListNotificationsQueryDto,
  ) {
    return this.notifications.listForUser(organizationId, userId, query);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Read my email preferences for this organization' })
  getPreferences(@CurrentOrganizationId() organizationId: string, @CurrentUserId() userId: string) {
    return this.preferences.get(organizationId, userId);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Replace my email preferences for this organization' })
  setPreferences(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.preferences.set(organizationId, userId, dto);
  }

  @Get('unread-count')
  async unreadCount(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
  ) {
    return { unread: await this.notifications.unreadCount(organizationId, userId) };
  }

  @Post('read-all')
  @HttpCode(200)
  async markAllRead(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
  ) {
    return { updated: await this.notifications.markAllRead(organizationId, userId) };
  }

  @Post(':id/read')
  @HttpCode(200)
  markRead(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notifications.markRead(organizationId, userId, id);
  }
}
