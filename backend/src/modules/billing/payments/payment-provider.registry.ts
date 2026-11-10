import { Injectable } from '@nestjs/common';
import { PaymentProviderUnavailableError } from '../billing.errors';
import { MockPaymentProvider } from './mock-payment.provider';
import { PaymentProvider, PaymentProviderName } from './payment-provider.interface';
import { RazorpayPaymentProvider } from './razorpay-payment.provider';
import { StripePaymentProvider } from './stripe-payment.provider';

const PROVIDER_NAMES: PaymentProviderName[] = ['mock', 'razorpay', 'stripe'];

@Injectable()
export class PaymentProviderRegistry {
  private readonly providers: PaymentProvider[];

  constructor(
    mock: MockPaymentProvider,
    razorpay: RazorpayPaymentProvider,
    stripe: StripePaymentProvider,
  ) {
    this.providers = [razorpay, stripe, mock];
  }

  isKnownName(name: string): name is PaymentProviderName {
    return PROVIDER_NAMES.includes(name as PaymentProviderName);
  }

  // Throws when the provider is unknown or its credentials are missing so webhooks for disabled
  // providers are rejected instead of silently accepted.
  resolve(name: string): PaymentProvider {
    const provider = this.providers.find((p) => p.name === name);
    if (!provider || !provider.isEnabled()) {
      throw new PaymentProviderUnavailableError(name);
    }
    return provider;
  }

  // Real providers win over the mock when configured, so development falls back to mock automatically.
  resolveDefault(): PaymentProvider {
    const enabled = this.providers.find((p) => p.isEnabled());
    if (!enabled) {
      throw new PaymentProviderUnavailableError('default');
    }
    return enabled;
  }

  listEnabled(): PaymentProviderName[] {
    return this.providers.filter((p) => p.isEnabled()).map((p) => p.name);
  }
}
