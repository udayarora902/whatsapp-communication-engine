import {
  Body,
  Controller,
  Get,
  Header,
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
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { BillingService } from './billing.service';
import {
  CancelSubscriptionDto,
  ChangePlanDto,
  CheckoutDto,
  UsageHistoryQueryDto,
  UpdateTaxDetailsDto,
  UsageQueryDto,
} from './dto/billing.dto';
import { InvoicesService } from './invoices.service';
import { TaxDetailsService } from './invoicing/tax-details.service';
import { CheckoutService } from './payments/checkout.service';
import { SubscriptionsService } from './subscriptions.service';
import { UsageService } from './usage.service';

// Billing is a user-only surface: API keys are deliberately never allowed here.
@ApiTags('billing')
@ApiBearerAuth()
@Controller('v1/billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly subscriptions: SubscriptionsService,
    private readonly usage: UsageService,
    private readonly invoices: InvoicesService,
    private readonly checkout: CheckoutService,
    private readonly audit: AuditService,
    private readonly taxDetails: TaxDetailsService,
  ) {}

  @Get('plans')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'List the active plan catalog' })
  listPlans() {
    return this.billing.listPlans();
  }

  @Get('subscription')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'Current subscription with plan, limits and usage (created lazily)' })
  getSubscription(@CurrentOrganizationId() organizationId: string) {
    return this.subscriptions.getView(organizationId);
  }

  @Post('subscription/change')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BILLING_MANAGE)
  @ApiOperation({ summary: 'Upgrade immediately or schedule a downgrade for the period end' })
  async changePlan(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: ChangePlanDto,
  ) {
    const result = await this.subscriptions.changePlan(
      organizationId,
      dto.planKey,
      dto.billingInterval,
    );
    await this.audit.recordFor(principal, {
      action: 'billing.plan_changed',
      resourceType: 'subscription',
      resourceId: result.subscription.id,
      metadata: {
        planKey: dto.planKey,
        billingInterval: dto.billingInterval,
        applied: result.applied,
      },
    });
    return result;
  }

  @Post('subscription/cancel')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BILLING_MANAGE)
  async cancel(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CancelSubscriptionDto,
  ) {
    const view = await this.subscriptions.cancel(organizationId, dto.atPeriodEnd);
    await this.audit.recordFor(principal, {
      action: 'billing.subscription_cancelled',
      resourceType: 'subscription',
      resourceId: view.id,
      metadata: { atPeriodEnd: dto.atPeriodEnd },
    });
    return view;
  }

  @Post('subscription/resume')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BILLING_MANAGE)
  async resume(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
  ) {
    const view = await this.subscriptions.resume(organizationId);
    await this.audit.recordFor(principal, {
      action: 'billing.subscription_resumed',
      resourceType: 'subscription',
      resourceId: view.id,
    });
    return view;
  }

  @Post('checkout')
  @HttpCode(201)
  @RequirePermissions(PERMISSIONS.BILLING_MANAGE)
  @ApiOperation({ summary: 'Create a hosted checkout session for a paid plan' })
  async createCheckout(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CheckoutDto,
  ) {
    const result = await this.checkout.createCheckout(
      organizationId,
      dto.planKey,
      dto.billingInterval,
      dto.provider,
    );
    await this.audit.recordFor(principal, {
      action: 'billing.checkout_created',
      resourceType: 'invoice',
      resourceId: result.invoiceId,
      metadata: {
        provider: result.provider,
        planKey: dto.planKey,
        billingInterval: dto.billingInterval,
      },
    });
    return result;
  }

  @Get('invoices')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  listInvoices(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.invoices.list(organizationId, query);
  }

  @Get('invoices/:id')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  getInvoice(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.invoices.get(organizationId, id);
  }

  @Get('invoices/:id/html')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'private, no-store')
  @ApiOperation({ summary: 'Printable HTML rendering of an invoice' })
  getInvoiceHtml(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.invoices.renderHtml(organizationId, id);
  }

  @Get('tax-details')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'GSTIN and state used for GST on invoices' })
  getTaxDetails(@CurrentOrganizationId() organizationId: string) {
    return this.taxDetails.get(organizationId);
  }

  @Put('tax-details')
  @RequirePermissions(PERMISSIONS.BILLING_MANAGE)
  @ApiOperation({ summary: 'Set GSTIN and state; applies to invoices created afterwards' })
  async setTaxDetails(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: UpdateTaxDetailsDto,
  ) {
    const result = await this.taxDetails.set(organizationId, dto.state, dto.gstin ?? null);
    await this.audit.recordFor(principal, {
      action: 'billing.tax_details_updated',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { state: result.state, hasGstin: result.gstin !== null },
    });
    return result;
  }

  @Get('usage')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'Per meter totals, limits and percentages for one UTC month' })
  getUsage(@CurrentOrganizationId() organizationId: string, @Query() query: UsageQueryDto) {
    return this.usage.getUsageSummary(organizationId, query.period);
  }

  @Get('usage/history')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  getUsageHistory(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: UsageHistoryQueryDto,
  ) {
    return this.usage.getUsageHistory(organizationId, query.months);
  }
}
