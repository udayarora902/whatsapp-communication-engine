import { EVENTS } from '../../common/events/event-names';

// Namespaced commerce events emitted by the integrations domain. They are not part of the shared
// event catalog because only automation consumes them; EventName accepts namespaced strings.
export const COMMERCE_EVENTS = {
  ORDER_CREATED: EVENTS.ORDER_CREATED,
  ORDER_DELIVERED: EVENTS.ORDER_DELIVERED,
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_SHIPPED: 'order.shipped',
  ORDER_OUT_FOR_DELIVERY: 'order.out_for_delivery',
  REFUND_CREATED: 'refund.created',
  ORDER_PREPAID_CONVERTED: 'order.prepaid_converted',
} as const;

export type CommerceEventName = (typeof COMMERCE_EVENTS)[keyof typeof COMMERCE_EVENTS];

// Events that describe the progress of one order. Automations started by any of them carry an
// orderId and are deduplicated and cancelled per order.
export const ORDER_PROGRESS_EVENTS: readonly string[] = [
  COMMERCE_EVENTS.ORDER_CREATED,
  COMMERCE_EVENTS.ORDER_SHIPPED,
  COMMERCE_EVENTS.ORDER_OUT_FOR_DELIVERY,
  COMMERCE_EVENTS.ORDER_DELIVERED,
  COMMERCE_EVENTS.ORDER_PREPAID_CONVERTED,
];

// Tag written on the Shopify order once a COD order was paid through a payment link.
export const PREPAID_CONVERTED_TAG = 'prepaid-converted';

export interface ShippingAddressSummary {
  city: string | null;
  pincode: string | null;
}

export interface CommerceLineItem {
  name: string;
  quantity: number;
  price: number;
  sku?: string;
  variantId?: string;
  productId?: string;
}

// Shape of the payload published for every order level commerce event. Optional fields are null
// rather than missing so templates and conditions can rely on the keys being present.
// A type alias (not an interface) so it is assignable to the Record payload of domain events.
export type OrderEventPayload = {
  contactId: string;
  integrationId: string;
  provider: string;
  orderId: string;
  orderNumber: string | null;
  name: string | null;
  amount: number;
  currency: string;
  paymentGateway: string | null;
  isCod: boolean;
  financialStatus: string | null;
  lineItems: CommerceLineItem[];
  items: CommerceLineItem[];
  shippingAddress: ShippingAddressSummary;
  trackingNumber: string | null;
  trackingUrl: string | null;
  carrier: string | null;
  discountCodes: string[];
  customerLocale: string | null;
  checkoutToken: string | null;
  cancelReason: string | null;
  refundId: string | null;
  refundAmount: number | null;
  fulfillmentId: string | null;
  shipmentStatus: string | null;
};
