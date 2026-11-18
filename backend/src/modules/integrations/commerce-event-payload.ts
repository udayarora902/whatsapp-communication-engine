import { NormalizedOrder } from './connectors/connector.interface';
import { CommerceLineItem, OrderEventPayload } from './commerce-events';

export interface CommerceEventBase {
  contactId: string;
  integrationId: string;
  provider: string;
}

// Flattens a normalized order into the payload automation sees under event.payload. Missing
// values become null so Handlebars templates and conditions always find the key.
export function orderEventPayload(
  base: CommerceEventBase,
  order: NormalizedOrder,
): OrderEventPayload {
  const items: CommerceLineItem[] = (order.items ?? []).map((item) => ({ ...item }));
  return {
    ...base,
    orderId: order.id,
    orderNumber: order.number ?? null,
    name: order.name ?? order.number ?? null,
    amount: order.amount,
    currency: order.currency,
    paymentGateway: order.paymentGateway ?? null,
    isCod: order.isCod === true,
    financialStatus: order.financialStatus ?? null,
    lineItems: items,
    items,
    shippingAddress: {
      city: order.shippingCity ?? null,
      pincode: order.shippingPincode ?? null,
    },
    trackingNumber: order.trackingNumber ?? null,
    trackingUrl: order.trackingUrl ?? null,
    carrier: order.carrier ?? null,
    discountCodes: order.discountCodes ?? [],
    customerLocale: order.customerLocale ?? null,
    checkoutToken: order.checkoutToken ?? null,
    cancelReason: order.cancelReason ?? null,
    refundId: order.refundId ?? null,
    refundAmount: order.refundAmount ?? null,
    fulfillmentId: order.fulfillmentId ?? null,
    shipmentStatus: order.shipmentStatus ?? null,
  };
}
