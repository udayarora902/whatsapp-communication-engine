import { HttpStatus, Injectable } from '@nestjs/common';
import { ProviderKind } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.errors';
import { EvolutionProvider } from './evolution/evolution.provider';
import { MetaCloudProvider } from './meta-cloud/meta-cloud.provider';
import { MockProvider } from './mock/mock.provider';
import { MessagingProvider } from './provider.interface';

@Injectable()
export class ProviderRegistry {
  private readonly providers: Map<ProviderKind, MessagingProvider>;

  constructor(meta: MetaCloudProvider, mock: MockProvider, evolution: EvolutionProvider) {
    this.providers = new Map<ProviderKind, MessagingProvider>([
      [ProviderKind.META_CLOUD, meta],
      [ProviderKind.MOCK, mock],
      [ProviderKind.EVOLUTION, evolution],
    ]);
  }

  resolve(kind: ProviderKind): MessagingProvider {
    const provider = this.providers.get(kind);
    if (!provider) {
      throw new DomainError(
        'PROVIDER_NOT_SUPPORTED',
        `Provider ${kind} is not supported`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return provider;
  }

  has(kind: ProviderKind): boolean {
    return this.providers.has(kind);
  }
}
