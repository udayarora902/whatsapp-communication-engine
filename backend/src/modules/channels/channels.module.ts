import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ChannelCredentialsService } from './channel-credentials.service';
import { ChannelHealthService } from './channel-health.service';
import { ChannelLifecycleService } from './channel-lifecycle.service';
import { ChannelOnboardingController } from './channel-onboarding.controller';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { EmbeddedSignupService } from './embedded-signup.service';
import { EvolutionChannelsService } from './evolution-channels.service';
import { EvolutionClient } from './providers/evolution/evolution.client';
import { EvolutionProvider } from './providers/evolution/evolution.provider';
import { MetaCloudProvider } from './providers/meta-cloud/meta-cloud.provider';
import { MetaEmbeddedSignupApi } from './providers/meta-cloud/meta-embedded-signup.api';
import { MetaFlowsApi } from './providers/meta-cloud/meta-flows.api';
import { MetaGraphClient } from './providers/meta-cloud/meta-graph.client';
import { MockProvider } from './providers/mock/mock.provider';
import { ProviderRegistry } from './providers/provider.registry';

@Module({
  imports: [BillingModule],
  // The onboarding controller is registered first so its literal routes are matched before :id.
  controllers: [ChannelOnboardingController, ChannelsController],
  providers: [
    MetaGraphClient,
    MetaEmbeddedSignupApi,
    MetaFlowsApi,
    MetaCloudProvider,
    MockProvider,
    EvolutionClient,
    EvolutionProvider,
    ProviderRegistry,
    ChannelCredentialsService,
    ChannelsService,
    ChannelLifecycleService,
    ChannelHealthService,
    EmbeddedSignupService,
    EvolutionChannelsService,
  ],
  exports: [
    ChannelsService,
    ChannelHealthService,
    ChannelCredentialsService,
    ProviderRegistry,
    MetaCloudProvider,
    MockProvider,
    EvolutionProvider,
    EvolutionChannelsService,
    MetaFlowsApi,
  ],
})
export class ChannelsModule {}
