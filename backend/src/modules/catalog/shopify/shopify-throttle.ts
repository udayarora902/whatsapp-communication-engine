import { ShopifyGraphqlCost } from './shopify-product.types';

// Keep a safety margin above the next query's cost so concurrent syncs for the same shop (another
// catalog, the integrations owner) do not push the bucket into a THROTTLED response.
const SAFETY_MARGIN = 50;
const MAX_DELAY_MS = 30000;

// Decides how long to wait before the next GraphQL call. Shopify refills the bucket at
// restoreRate points per second, so the wait is the deficit divided by that rate.
export function throttleDelayMs(
  cost: ShopifyGraphqlCost | undefined,
  nextQueryCost: number,
): number {
  const status = cost?.throttleStatus;
  if (!status || status.restoreRate <= 0) {
    return 0;
  }
  const needed = Math.min(nextQueryCost + SAFETY_MARGIN, status.maximumAvailable);
  if (status.currentlyAvailable >= needed) {
    return 0;
  }
  const deficit = needed - status.currentlyAvailable;
  return Math.min(Math.ceil((deficit / status.restoreRate) * 1000), MAX_DELAY_MS);
}

export function isThrottledError(
  errors: Array<{ extensions?: { code?: string } }> | undefined,
): boolean {
  return (errors ?? []).some((error) => error.extensions?.code === 'THROTTLED');
}
