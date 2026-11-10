import { Controller, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentProviderUnavailableError } from './billing.errors';
import { PaymentEventsService } from './payments/payment-events.service';
import { lowerCaseHeaders } from './payments/payment-provider.interface';
import { PaymentProviderRegistry } from './payments/payment-provider.registry';

// Provider webhooks are public and authenticated by signature only. The raw body is required for the
// HMAC check, so the app must be created with rawBody enabled (main.ts and TestApp both do).
@ApiTags('billing')
@Controller('v1/billing/webhooks')
export class BillingWebhooksController {
  private readonly logger = new Logger(BillingWebhooksController.name);

  constructor(
    private readonly providers: PaymentProviderRegistry,
    private readonly events: PaymentEventsService,
  ) {}

  @Public()
  @Post(':provider')
  @HttpCode(200)
  @ApiOperation({ summary: 'Receive a payment provider webhook' })
  async receive(@Param('provider') providerName: string, @Req() req: Request) {
    if (!this.providers.isKnownName(providerName)) {
      throw new PaymentProviderUnavailableError(providerName);
    }
    const provider = this.providers.resolve(providerName);
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const events = provider.parseWebhook(rawBody, lowerCaseHeaders(req.headers));
    const { applied, duplicates } = await this.events.applyAll(events);
    this.logger.log(
      `Processed ${events.length} ${providerName} webhook event(s), applied ${applied}, duplicates ${duplicates}`,
    );
    return { received: true, events: events.length, applied, duplicates };
  }
}
