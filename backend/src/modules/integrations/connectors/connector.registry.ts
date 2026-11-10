import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { UnsupportedProviderError } from '../integrations.errors';
import { IntegrationConnector } from './connector.interface';
import { GenericRestConnector } from './generic-rest/generic-rest.connector';
import { GenericWebhookConnector } from './generic-webhook/generic-webhook.connector';
import { GoogleOAuthClient } from './google-sheets/google-oauth.client';
import { GoogleSheetsConnector } from './google-sheets/google-sheets.connector';
import { GoogleSheetsService } from './google-sheets/google-sheets.service';
import { RazorpayConnector } from './razorpay/razorpay.connector';
import { ShopifyConnector } from './shopify/shopify.connector';
import { SmtpConnector } from './smtp/smtp.connector';
import { StripeConnector } from './stripe/stripe.connector';
import { WooCommerceConnector } from './woocommerce/woocommerce.connector';

@Injectable()
export class ConnectorRegistry {
  private readonly connectors = new Map<IntegrationProvider, IntegrationConnector>();

  constructor(
    shopify: ShopifyConnector,
    woocommerce: WooCommerceConnector,
    razorpay: RazorpayConnector,
    stripe: StripeConnector,
    genericRest: GenericRestConnector,
    genericWebhook: GenericWebhookConnector,
    smtp: SmtpConnector,
    googleSheets: GoogleSheetsConnector,
  ) {
    for (const connector of [
      shopify,
      woocommerce,
      razorpay,
      stripe,
      genericRest,
      genericWebhook,
      smtp,
      googleSheets,
    ]) {
      this.connectors.set(connector.provider, connector);
    }
  }

  get(provider: IntegrationProvider | string): IntegrationConnector {
    const connector = this.connectors.get(provider as IntegrationProvider);
    if (!connector) {
      throw new UnsupportedProviderError(String(provider));
    }
    return connector;
  }

  resolveProvider(slug: string): IntegrationProvider {
    const upper = slug.toUpperCase().replace(/-/g, '_');
    if (!(upper in IntegrationProvider)) {
      throw new UnsupportedProviderError(slug);
    }
    return upper as IntegrationProvider;
  }

  list(): Array<{
    provider: IntegrationProvider;
    authType: string;
    supportedAuthTypes: string[];
    supportsWebhooks: boolean;
  }> {
    return [...this.connectors.values()].map((c) => ({
      provider: c.provider,
      authType: c.authType,
      supportedAuthTypes: c.supportedAuthTypes,
      supportsWebhooks: c.supportsWebhooks,
    }));
  }
}

export const CONNECTOR_PROVIDERS = [
  ShopifyConnector,
  WooCommerceConnector,
  RazorpayConnector,
  StripeConnector,
  GenericRestConnector,
  GenericWebhookConnector,
  SmtpConnector,
  GoogleSheetsConnector,
  GoogleOAuthClient,
  GoogleSheetsService,
  ConnectorRegistry,
];
