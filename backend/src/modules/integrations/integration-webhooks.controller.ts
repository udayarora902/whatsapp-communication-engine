import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { IntegrationEventsService } from './integration-events.service';

// Inbound provider webhooks. The route is public because providers cannot authenticate with our
// tokens; each request is verified against the integration's stored webhook secret instead.
@ApiTags('integrations')
@Controller('v1/webhooks/integrations')
export class IntegrationWebhooksController {
  constructor(private readonly events: IntegrationEventsService) {}

  @Public()
  @Post(':provider/:integrationId')
  @HttpCode(200)
  receive(
    @Param('provider') provider: string,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Req() request: Request,
    @Body() body: unknown,
  ) {
    const rawBody = request.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    return this.events.receiveWebhook(provider, integrationId, rawBody, body, request.headers);
  }
}
