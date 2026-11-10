import { Injectable, Logger } from '@nestjs/common';
import { Message, Prisma } from '@prisma/client';
import { Job, JobsOptions, UnrecoverableError } from 'bullmq';
import { StorageService } from '../../infra/storage/storage.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { asRecord } from '../channels/channel-credentials.service';
import { ChannelsService } from '../channels/channels.service';
import { toProviderError } from '../channels/providers/provider.errors';
import { ProviderRegistry } from '../channels/providers/provider.registry';
import { ALLOWED_MEDIA_TYPES } from './media.service';

export interface MediaDownloadJobData {
  messageId: string;
  organizationId: string;
}

export type MediaJob = Pick<Job<MediaDownloadJobData>, 'data'> &
  Partial<Pick<Job<MediaDownloadJobData>, 'attemptsMade' | 'opts'>>;

export type MediaStatus = 'pending' | 'stored' | 'failed' | 'rejected';

export const INBOUND_MEDIA_MAX_BYTES = 100 * 1024 * 1024;

export const MEDIA_DOWNLOAD_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5000 },
};

// Three colon separated parts, which is the only colon form BullMQ accepts for custom ids.
export function mediaDownloadJobId(messageId: string): string {
  return `media:${messageId}:download`;
}

const EXTENSION_FOR_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

// Downloads inbound media after the message row exists, so a slow or failing media endpoint never
// delays or drops the message itself. Progress is recorded in payload.mediaStatus.
@Injectable()
export class MediaDownloadHandler {
  private readonly logger = new Logger(MediaDownloadHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly registry: ProviderRegistry,
    private readonly storage: StorageService,
  ) {}

  async handle(job: MediaJob): Promise<MediaStatus | 'skipped'> {
    const { messageId, organizationId } = job.data;
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, organizationId },
    });
    if (!message) {
      return 'skipped';
    }
    const payload = asRecord(message.payload);
    if (message.mediaKey || payload.mediaStatus === 'stored') {
      return 'skipped';
    }
    const media = asRecord(payload.media);
    const providerMediaId = typeof media.providerMediaId === 'string' ? media.providerMediaId : '';
    const loaded = providerMediaId ? await this.channels.loadWithContext(message.channelId) : null;
    if (!loaded || loaded.channel.organizationId !== organizationId) {
      await this.mark(message, 'failed', {
        reason: providerMediaId ? 'channel_missing' : 'media_id_missing',
      });
      return 'failed';
    }
    let downloaded;
    try {
      downloaded = await this.registry
        .resolve(loaded.channel.provider)
        .downloadMedia(loaded.ctx, providerMediaId, { maxBytes: INBOUND_MEDIA_MAX_BYTES });
    } catch (error) {
      const failure = toProviderError(error);
      if (failure.code === 'MEDIA_TOO_LARGE') {
        await this.mark(message, 'rejected', { reason: 'too_large' });
        return 'rejected';
      }
      const attempts = job.opts?.attempts ?? 1;
      const lastAttempt = (job.attemptsMade ?? 0) + 1 >= attempts;
      if (!failure.isRetryable || lastAttempt) {
        await this.mark(message, 'failed', { reason: failure.code });
        throw new UnrecoverableError(failure.code);
      }
      throw failure;
    }
    const mimeType = normalizeMime(
      typeof media.mimeType === 'string' ? media.mimeType : downloaded.mimeType,
    );
    if (!ALLOWED_MEDIA_TYPES.has(mimeType)) {
      await this.mark(message, 'rejected', { reason: 'mime_not_allowed', mimeType });
      return 'rejected';
    }
    if (downloaded.buffer.length > INBOUND_MEDIA_MAX_BYTES) {
      await this.mark(message, 'rejected', { reason: 'too_large' });
      return 'rejected';
    }
    const filename =
      (typeof media.filename === 'string' ? media.filename : undefined) ??
      downloaded.filename ??
      `${providerMediaId}${EXTENSION_FOR_MIME[mimeType] ?? ''}`;
    const key = this.storage.buildKey(organizationId, 'inbound-media', filename);
    await this.storage.put(key, downloaded.buffer, mimeType);
    await this.prisma.message.updateMany({
      where: { id: message.id, organizationId },
      data: {
        mediaKey: key,
        mediaMimeType: mimeType,
        payload: { ...payload, mediaStatus: 'stored', mediaSize: downloaded.buffer.length },
      },
    });
    return 'stored';
  }

  private async mark(message: Message, status: MediaStatus, extra: Record<string, unknown>) {
    this.logger.warn({ messageId: message.id, status, ...extra }, 'Inbound media not stored');
    const payload = { ...asRecord(message.payload), mediaStatus: status, mediaError: extra };
    await this.prisma.message.updateMany({
      where: { id: message.id, organizationId: message.organizationId },
      data: { payload: payload as Prisma.InputJsonValue },
    });
  }
}

export function normalizeMime(value: string): string {
  return value.split(';')[0].trim().toLowerCase();
}
