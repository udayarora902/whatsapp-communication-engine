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
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  CreateWebhookSubscriptionDto,
  UpdateWebhookSubscriptionDto,
  WebhookDeliveriesQueryDto,
} from './dto/webhook-subscriptions.dto';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookSubscriptionsService } from './webhook-subscriptions.service';

@ApiTags('developer')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/webhooks/subscriptions')
@AllowApiKey()
@RequirePermissions(PERMISSIONS.WEBHOOKS_MANAGE)
export class WebhookSubscriptionsController {
  constructor(
    private readonly subscriptions: WebhookSubscriptionsService,
    private readonly deliveries: WebhookDeliveriesService,
  ) {}

  @Get()
  list(@CurrentOrganizationId() organizationId: string) {
    return this.subscriptions.list(organizationId);
  }

  @Post()
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateWebhookSubscriptionDto,
  ) {
    return this.subscriptions.create(organizationId, principal, dto);
  }

  @Get(':id')
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.get(organizationId, id);
  }

  @Patch(':id')
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookSubscriptionDto,
  ) {
    return this.subscriptions.update(organizationId, principal, id, dto);
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  rotate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.subscriptions.rotateSecret(organizationId, principal, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.subscriptions.remove(organizationId, principal, id);
  }

  @Get(':id/deliveries')
  listDeliveries(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: WebhookDeliveriesQueryDto,
  ) {
    return this.deliveries.list(organizationId, id, query);
  }

  @Post(':id/deliveries/:deliveryId/replay')
  replay(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ) {
    return this.deliveries.replay(organizationId, id, deliveryId);
  }

  @Post(':id/test')
  test(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.sendTest(organizationId, id);
  }
}
