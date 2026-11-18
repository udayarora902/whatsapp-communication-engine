import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderKind } from '@prisma/client';
import { createHash, randomInt } from 'node:crypto';
import { DomainError, ProviderDomainError } from '../../common/errors/domain.errors';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { ChannelCredentialsService } from './channel-credentials.service';
import { ChannelsService, ChannelView } from './channels.service';
import { EmbeddedSignupDto } from './dto/channel-onboarding.dto';
import { MetaEmbeddedSignupApi } from './providers/meta-cloud/meta-embedded-signup.api';
import { ProviderError } from './providers/provider.errors';
import { ProviderPhoneNumber } from './providers/provider.interface';

export const META_REGISTRATION_PIN_KIND = 'registration_pin';
// Meta error codes returned by /register for numbers protected by two step verification.
const TWO_STEP_PIN_MISMATCH = 133005;
const TWO_STEP_PIN_THROTTLED = new Set([133008, 133009]);
// The signup code is single use, so the exchanged token is kept (encrypted) long enough for the
// client to retry with the PIN without restarting Embedded Signup.
const SIGNUP_TOKEN_TTL_SECONDS = 600;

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
    private readonly redis: RedisService,
    private readonly encryption: EncryptionService,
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
    const token = await this.businessToken(organizationId, dto.code);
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
    const pin = dto.pin ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.register(phone.phoneNumberId, wabaId, token, pin, dto.pin !== undefined);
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
    await this.redis.del(this.tokenKey(organizationId, dto.code));
    return {
      channel: await this.channels.get(organizationId, created.id),
      wabaId,
      phoneNumberId: phone.phoneNumberId,
      webhookSubscribed,
    };
  }

  private tokenKey(organizationId: string, code: string): string {
    const digest = createHash('sha256').update(code).digest('hex').slice(0, 32);
    return this.redis.key('signup-token', organizationId, digest);
  }

  private async businessToken(organizationId: string, code: string): Promise<string> {
    const key = this.tokenKey(organizationId, code);
    const cached = await this.redis.client.get(key);
    if (cached) {
      return this.encryption.decrypt(cached);
    }
    const token = await this.api.exchangeCode(code);
    await this.redis.client.set(
      key,
      this.encryption.encrypt(token).ciphertext,
      'EX',
      SIGNUP_TOKEN_TTL_SECONDS,
    );
    return token;
  }

  // Numbers that already have two step verification reject a random PIN. The client is asked for
  // the existing PIN with a 409 and retries with the same code while the token is cached.
  private async register(
    phoneNumberId: string,
    wabaId: string,
    token: string,
    pin: string,
    pinSupplied: boolean,
  ): Promise<void> {
    try {
      await this.api.registerPhoneNumber(phoneNumberId, token, pin);
    } catch (error) {
      const code = error instanceof ProviderError ? Number(error.providerCode) : undefined;
      const details = { phoneNumberId, wabaId, retryWindowSeconds: SIGNUP_TOKEN_TTL_SECONDS };
      if (code === TWO_STEP_PIN_MISMATCH) {
        throw pinSupplied
          ? new DomainError(
              'TWO_STEP_PIN_INVALID',
              'The two step verification PIN is incorrect',
              HttpStatus.CONFLICT,
              details,
            )
          : new DomainError(
              'TWO_STEP_PIN_REQUIRED',
              'This number has two step verification; retry with its six digit pin',
              HttpStatus.CONFLICT,
              details,
            );
      }
      if (code !== undefined && TWO_STEP_PIN_THROTTLED.has(code)) {
        throw new DomainError(
          'TWO_STEP_PIN_RATE_LIMITED',
          'Too many PIN attempts; wait before retrying',
          HttpStatus.TOO_MANY_REQUESTS,
          details,
        );
      }
      throw error;
    }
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
