import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { ProviderKind } from '@prisma/client';
import { Queue } from 'bullmq';
import { Request } from 'express';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { DomainError, InvalidStateDomainError } from '../../common/errors/domain.errors';
import { normalizePhone, toWaId } from '../../common/utils/phone';
import { QUEUES } from '../../infra/queue/queue-names';
import { ChannelsService } from '../channels/channels.service';
import { EvolutionChannelsService } from '../channels/evolution-channels.service';
import {
  EVOLUTION_WEBHOOK_SECRET_KIND,
  verifyApiKey,
} from '../channels/providers/evolution/evolution.provider';
import { MetaCloudProvider } from '../channels/providers/meta-cloud/meta-cloud.provider';
import { MockProvider } from '../channels/providers/mock/mock.provider';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { MockInboundMessageDto, MockStatusUpdateDto } from './dto/webhooks.dto';
import { buildWebhookJobId, WebhookInboundJobData } from './webhook-jobs';

const SIGNATURE_HEADER = 'x-hub-signature-256';

@ApiTags('webhooks')
@Controller('v1/webhooks/whatsapp')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly meta: MetaCloudProvider,
    private readonly mock: MockProvider,
    private readonly channels: ChannelsService,
    private readonly evolution: EvolutionChannelsService,
    @InjectQueue(QUEUES.WEBHOOK_INBOUND) private readonly queue: Queue<WebhookInboundJobData>,
  ) {}

  @Public()
  @Get('meta')
  @Header('content-type', 'text/plain')
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    const expected = this.config.get<string>('meta.webhookVerifyToken');
    if (mode !== 'subscribe' || !expected || token !== expected || !challenge) {
      throw new DomainError(
        'WEBHOOK_VERIFY_FAILED',
        'Webhook verification failed',
        HttpStatus.FORBIDDEN,
      );
    }
    return challenge;
  }

  // Meta expects a fast 200. The body is validated only for its signature here; parsing and all
  // database work happen in the WEBHOOK_INBOUND processor.
  @Public()
  @Post('meta')
  @HttpCode(200)
  async receiveMeta(
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<{ received: boolean }> {
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    const signature = request.headers[SIGNATURE_HEADER];
    if (
      !this.meta.verifyWebhookSignature(raw, typeof signature === 'string' ? signature : undefined)
    ) {
      throw new DomainError(
        'WEBHOOK_SIGNATURE_INVALID',
        'Invalid webhook signature',
        HttpStatus.UNAUTHORIZED,
      );
    }
    await this.enqueue(
      {
        provider: ProviderKind.META_CLOUD,
        body,
        receivedAt: new Date().toISOString(),
      },
      buildWebhookJobId(ProviderKind.META_CLOUD, raw),
    );
    return { received: true };
  }

  // Evolution posts every instance event here. The apikey header must equal the per channel
  // webhook secret configured on the instance; unknown channels get the same 401 as bad keys so
  // channel ids cannot be probed.
  @Public()
  @Post('evolution/:channelId')
  @HttpCode(200)
  async receiveEvolution(
    @Req() request: Request,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
  ): Promise<{ received: boolean }> {
    if (this.config.get<boolean>('integrations.evolutionEnabled') !== true) {
      throw new DomainError(
        'PROVIDER_DISABLED',
        'The Evolution provider is disabled on this platform',
        HttpStatus.FORBIDDEN,
      );
    }
    const loaded = await this.channels.loadWithContext(channelId);
    const header = request.headers.apikey;
    const valid =
      loaded?.channel.provider === ProviderKind.EVOLUTION &&
      verifyApiKey(
        loaded.ctx.credentials[EVOLUTION_WEBHOOK_SECRET_KIND],
        typeof header === 'string' ? header : undefined,
      );
    if (!valid) {
      throw new DomainError(
        'WEBHOOK_SIGNATURE_INVALID',
        'Invalid webhook api key',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (!(await this.evolution.isEnabledFor(loaded.channel.organizationId))) {
      throw new DomainError(
        'PROVIDER_DISABLED_FOR_ORGANIZATION',
        'The Evolution provider is not enabled for this organization',
        HttpStatus.FORBIDDEN,
      );
    }
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    await this.enqueue(
      { provider: ProviderKind.EVOLUTION, body, channelId, receivedAt: new Date().toISOString() },
      buildWebhookJobId(ProviderKind.EVOLUTION, Buffer.concat([Buffer.from(channelId), raw])),
    );
    return { received: true };
  }

  @Post('mock/:channelId')
  @HttpCode(202)
  @ApiExcludeEndpoint(process.env.NODE_ENV === 'production')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async receiveMockMessage(
    @CurrentOrganizationId() organizationId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() dto: MockInboundMessageDto,
  ): Promise<{ jobId: string; providerMessageId: string }> {
    const channel = await this.requireMockChannel(organizationId, channelId);
    const from = toWaId(normalizePhone(dto.from));
    const providerMessageId =
      dto.providerMessageId ??
      `wamid.mock.in.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const body = this.mock.buildInboundPayload({
      phoneNumberId: channel.externalId ?? channel.id,
      from,
      text: dto.text,
      type: dto.type,
      profileName: dto.profileName,
      providerMessageId,
      mediaId: dto.mediaId,
      mimeType: dto.mimeType,
      interactive: dto.interactive,
      referral: dto.referral,
      contextProviderMessageId: dto.contextProviderMessageId,
    });
    const jobId = await this.enqueueMock(channel.id, body);
    return { jobId, providerMessageId };
  }

  @Post('mock/:channelId/status')
  @HttpCode(202)
  @ApiExcludeEndpoint(process.env.NODE_ENV === 'production')
  @RequirePermissions(PERMISSIONS.CHANNELS_MANAGE)
  async receiveMockStatus(
    @CurrentOrganizationId() organizationId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() dto: MockStatusUpdateDto,
  ): Promise<{ jobId: string }> {
    const channel = await this.requireMockChannel(organizationId, channelId);
    const body = this.mock.buildStatusPayload({
      phoneNumberId: channel.externalId ?? channel.id,
      providerMessageId: dto.providerMessageId,
      status: dto.status,
      errorCode: dto.errorCode,
      errorMessage: dto.errorMessage,
    });
    return { jobId: await this.enqueueMock(channel.id, body) };
  }

  private async requireMockChannel(organizationId: string, channelId: string) {
    this.channels.assertMockAllowed();
    const channel = await this.channels.get(organizationId, channelId);
    if (channel.provider !== ProviderKind.MOCK) {
      throw new InvalidStateDomainError('Mock webhooks are only accepted for MOCK channels');
    }
    return channel;
  }

  private async enqueueMock(channelId: string, body: Record<string, unknown>): Promise<string> {
    const jobId = buildWebhookJobId(ProviderKind.MOCK, JSON.stringify(body));
    await this.enqueue(
      { provider: ProviderKind.MOCK, body, channelId, receivedAt: new Date().toISOString() },
      jobId,
    );
    return jobId;
  }

  private async enqueue(data: WebhookInboundJobData, jobId: string): Promise<void> {
    await this.queue.add('inbound', data, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
    this.logger.debug({ jobId, provider: data.provider }, 'Webhook queued');
  }
}
