// Payment provider credentials are read straight from process.env because the shared config module
// is owned by another team. Values are only ever used to sign requests and are never logged.
function optional(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

export interface RazorpayEnv {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

export interface StripeEnv {
  secretKey: string;
  webhookSecret: string;
}

export function razorpayEnv(): RazorpayEnv | null {
  const keyId = optional('RAZORPAY_KEY_ID');
  const keySecret = optional('RAZORPAY_KEY_SECRET');
  const webhookSecret = optional('RAZORPAY_WEBHOOK_SECRET');
  if (!keyId || !keySecret || !webhookSecret) {
    return null;
  }
  return { keyId, keySecret, webhookSecret };
}

export function stripeEnv(): StripeEnv | null {
  const secretKey = optional('STRIPE_SECRET_KEY');
  const webhookSecret = optional('STRIPE_WEBHOOK_SECRET');
  if (!secretKey || !webhookSecret) {
    return null;
  }
  return { secretKey, webhookSecret };
}

export function isMockPaymentsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.BILLING_MOCK_PAYMENTS === 'true';
}

export function appUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:3000';
}
