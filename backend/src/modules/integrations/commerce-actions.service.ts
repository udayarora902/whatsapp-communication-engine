import { Injectable } from '@nestjs/common';
import { Integration, IntegrationProvider, IntegrationStatus } from '@prisma/client';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  CreatedPaymentLink,
  PaymentLinkInput,
  RazorpayPaymentLinksApi,
} from './connectors/razorpay/razorpay-payment-links.api';
import {
  CreatedDiscountCode,
  DiscountCodeInput,
  ShopifyAdminApi,
} from './connectors/shopify/shopify-admin.api';
import { IntegrationCredentialsService } from './integration-credentials.service';

// Entry point for automation (and the event processor) to act on a tenant's store or payment
// account. Integrations are always looked up inside the caller's organization, so a workflow can
// never act through another tenant's credentials.
@Injectable()
export class CommerceActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: IntegrationCredentialsService,
    private readonly shopify: ShopifyAdminApi,
    private readonly razorpay: RazorpayPaymentLinksApi,
  ) {}

  // With an explicit id the integration must belong to the organization. Without one the
  // organization must have exactly one connected integration of the provider.
  async resolveIntegration(
    organizationId: string,
    provider: IntegrationProvider,
    integrationId?: string | null,
  ): Promise<Integration> {
    if (integrationId) {
      const integration = await this.prisma.integration.findFirst({
        where: { id: integrationId, organizationId, provider, deletedAt: null },
      });
      if (!integration) {
        throw new NotFoundDomainError('Integration', integrationId);
      }
      if (integration.status === IntegrationStatus.DISCONNECTED) {
        throw new InvalidStateDomainError(`${provider} integration is disconnected`);
      }
      return integration;
    }
    const candidates = await this.prisma.integration.findMany({
      where: { organizationId, provider, deletedAt: null, status: IntegrationStatus.CONNECTED },
      orderBy: { createdAt: 'asc' },
      take: 2,
    });
    if (candidates.length === 0) {
      throw new NotFoundDomainError(`Connected ${provider} integration`);
    }
    if (candidates.length > 1) {
      throw new ValidationDomainError(
        `Several ${provider} integrations are connected; set integrationId on the node`,
      );
    }
    return candidates[0];
  }

  async getShopifyOrder(organizationId: string, integrationId: string | null, orderId: string) {
    const integration = await this.resolveIntegration(
      organizationId,
      IntegrationProvider.SHOPIFY,
      integrationId,
    );
    return this.shopify.getOrder(this.credentials.decrypt(integration), orderId);
  }

  async addOrderTags(
    organizationId: string,
    integrationId: string | null,
    orderId: string,
    tags: string[],
  ) {
    const credentials = await this.shopifyCredentials(organizationId, integrationId);
    return this.shopify.addOrderTags(credentials, orderId, tags);
  }

  async cancelOrder(
    organizationId: string,
    integrationId: string | null,
    orderId: string,
    reason: string,
  ) {
    const credentials = await this.shopifyCredentials(organizationId, integrationId);
    return this.shopify.cancelOrder(credentials, orderId, reason);
  }

  async markOrderNote(
    organizationId: string,
    integrationId: string | null,
    orderId: string,
    note: string,
  ) {
    const credentials = await this.shopifyCredentials(organizationId, integrationId);
    return this.shopify.markOrderNote(credentials, orderId, note);
  }

  async createDiscountCode(
    organizationId: string,
    integrationId: string | null,
    input: DiscountCodeInput,
  ): Promise<CreatedDiscountCode> {
    const credentials = await this.shopifyCredentials(organizationId, integrationId);
    return this.shopify.createDiscountCode(credentials, input);
  }

  async createPaymentLink(
    organizationId: string,
    integrationId: string | null,
    input: PaymentLinkInput,
  ): Promise<CreatedPaymentLink & { integrationId: string }> {
    const integration = await this.resolveIntegration(
      organizationId,
      IntegrationProvider.RAZORPAY,
      integrationId,
    );
    const link = await this.razorpay.createPaymentLink(
      this.credentials.decrypt(integration),
      input,
    );
    return { ...link, integrationId: integration.id };
  }

  private async shopifyCredentials(organizationId: string, integrationId: string | null) {
    const integration = await this.resolveIntegration(
      organizationId,
      IntegrationProvider.SHOPIFY,
      integrationId,
    );
    return this.credentials.decrypt(integration);
  }
}
