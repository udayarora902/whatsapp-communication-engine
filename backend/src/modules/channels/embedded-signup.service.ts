import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderKind } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { DomainError, ProviderDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from './channel-credentials.service';
import { ChannelsService, ChannelView } from './channels.service';
import { EmbeddedSignupDto } from './dto/channel-onboarding.dto';
import { MetaEmbeddedSignupApi } from './providers/meta-cloud/meta-embedded-signup.api';
import { ProviderError } from './providers/provider.errors';
import { ProviderPhoneNumber } from './providers/provider.interface';

export const META_REGISTRATION_PIN_KIND = 'registration_pin';
export const REQUIRED_SIGNUP_SCOPES = [
  'whatsapp_business_management',
  'whatsapp_business_messaging',
];

export interface EmbeddedSignupConfig {
  appId: string | null;
  configId: string | null;
  graphApiVersion: string;
}

export interface EmbeddedSignupResult {
  channel: ChannelView;
  wabaId: string;
  phoneNumberId: string;
  webhookSubscribed: boolean;
}

// Orchestrates Meta Embedded Signup: code exchange, token introspection, phone number selection,
// registration and app subscription, then hands over to the manual creation path so both flows
// produce identical channels.
@Injectable()
export class EmbeddedSignupService {
  private readonly logger = new Logger(EmbeddedSignupService.name);

  constructor(
    private readonly api: MetaEmbeddedSignupApi,
    private readonly channels: ChannelsService,
    private readonly credentials: ChannelCredentialsService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  getConfig(): EmbeddedSignupConfig {
    return {
      appId: this.config.get<string>('meta.appId') ?? null,
      configId: this.config.get<string>('integrations.metaEmbeddedSignupConfigId') ?? null,
      graphApiVersion: this.config.get<string>('meta.graphApiVersion') ?? 'v21.0',
    };
  }

  async complete(organizationId: string, dto: EmbeddedSignupDto): Promise<EmbeddedSignupResult> {
    await this.channels.assertCanCreate(organizationId);
    this.api.appCredentials();
    try {
      return await this.run(organizationId, dto);
    } catch (error) {
      if (error instanceof ProviderError) {
        this.logger.warn({ organizationId, code: error.code }, 'Embedded signup failed at Meta');
        throw new ProviderDomainError('Meta rejected the embedded signup request', {
          code: error.code,
          providerCode: error.providerCode,
          retryable: error.isRetryable,
          reason: error.message,
        });
      }
      throw error;
    }
  }

  private async run(organizationId: string, dto: EmbeddedSignupDto): Promise<EmbeddedSignupResult> {
    const token = await this.api.exchangeCode(dto.code);
    const info = await this.api.debugToken(token);
    if (!info.isValid) {
      throw signupError('META_TOKEN_INVALID', 'Meta reports the business token as invalid');
    }
    const missing = REQUIRED_SIGNUP_SCOPES.filter((s) => !info.scopes.includes(s));
    if (missing.length > 0) {
      throw signupError('META_SCOPES_MISSING', 'Required WhatsApp permissions were not granted', {
        missing,
      });
    }
    const shared = sharedWabaIds(info.granularScopes);
    const wabaId = dto.wabaId ?? shared[0];
    if (!wabaId) {
      throw signupError('META_WABA_MISSING', 'No WhatsApp Business Account was shared');
    }
    if (shared.length > 0 && !shared.includes(wabaId)) {
      throw signupError('META_WABA_NOT_SHARED', 'This WABA was not shared with the app', {
        wabaId,
        shared,
      });
    }
    const numbers = await this.api.listPhoneNumbers(wabaId, token);
    const phone = selectPhoneNumber(numbers, dto.phoneNumberId);
    await this.channels.assertExternalIdFree(
      organizationId,
      ProviderKind.META_CLOUD,
      phone.phoneNumberId,
    );
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.api.registerPhoneNumber(phone.phoneNumberId, token, pin);
    const webhookSubscribed = await this.api.subscribeApp(wabaId, token);
    const created = await this.channels.createMetaCloud(organizationId, {
      name: dto.name ?? phone.verifiedName ?? phone.displayPhoneNumber,
      wabaId,
      phoneNumberId: phone.phoneNumberId,
      accessToken: token,
      displayPhoneNumber: phone.displayPhoneNumber,
      settings: dto.settings,
    });
    await this.credentials.store(created.id, META_REGISTRATION_PIN_KIND, pin);
    await this.prisma.whatsAppAccount.updateMany({
      where: { channelId: created.id, organizationId },
      data: {
        webhookSubscribed,
        metadata: {
          onboarding: 'embedded_signup',
          tokenExpiresAt: info.expiresAt ? new Date(info.expiresAt * 1000).toISOString() : null,
        },
      },
    });
    await this.prisma.whatsAppPhoneNumber.updateMany({
      where: { account: { channelId: created.id }, phoneNumberId: phone.phoneNumberId },
      data: {
        verifiedName: phone.verifiedName,
        qualityRating: phone.qualityRating,
        messagingLimitTier: phone.messagingLimitTier,
        status: phone.status,
      },
    });
    return {
      channel: await this.channels.get(organizationId, created.id),
      wabaId,
      phoneNumberId: phone.phoneNumberId,
      webhookSubscribed,
    };
  }
}

export function sharedWabaIds(granular: Array<{ scope: string; targetIds: string[] }>): string[] {
  const ids = new Set<string>();
  for (const entry of granular) {
    if (REQUIRED_SIGNUP_SCOPES.includes(entry.scope)) {
      entry.targetIds.forEach((id) => ids.add(id));
    }
  }
  return Array.from(ids);
}

export function selectPhoneNumber(
  numbers: ProviderPhoneNumber[],
  requested?: string,
): ProviderPhoneNumber {
  if (requested) {
    const match = numbers.find((n) => n.phoneNumberId === requested);
    if (!match) {
      throw signupError(
        'PHONE_NUMBER_NOT_IN_WABA',
        'The phone number does not belong to this WABA',
        {
          phoneNumberId: requested,
        },
      );
    }
    return match;
  }
  if (numbers.length === 1) {
    return numbers[0];
  }
  throw signupError(
    numbers.length === 0 ? 'PHONE_NUMBER_MISSING' : 'PHONE_NUMBER_SELECTION_REQUIRED',
    numbers.length === 0
      ? 'The WABA has no phone numbers'
      : 'The WABA has several phone numbers, pass phoneNumberId',
    {
      phoneNumbers: numbers.map((n) => ({
        phoneNumberId: n.phoneNumberId,
        displayPhoneNumber: n.displayPhoneNumber,
        verifiedName: n.verifiedName,
      })),
    },
  );
}

function signupError(code: string, message: string, details?: Record<string, unknown>) {
  return new DomainError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
}
