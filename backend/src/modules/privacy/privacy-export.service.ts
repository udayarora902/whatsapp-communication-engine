import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { JsonArchiveWriter, paginateById } from './archive-writer';
import { EXPORT_BATCH_SIZE } from './privacy.constants';

export const EXPORT_FORMAT = 'whatsapp-communication-engine.contact-export.v1';

export interface ExportResult {
  fileKey: string;
  size: number;
  counts: Record<string, number>;
}

const page = (cursor: string | undefined, take: number) => ({
  take,
  orderBy: { id: 'asc' as const },
  ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
});

@Injectable()
export class PrivacyExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  archiveKey(organizationId: string, requestId: string): string {
    const date = new Date().toISOString().slice(0, 10);
    return `${organizationId}/privacy-exports/${date}/${requestId}.json`;
  }

  // Builds the archive in a temp file and uploads it in one streamed put. Every query is scoped
  // to the organization, directly or through the owning contact or campaign.
  async buildArchive(
    organizationId: string,
    contactId: string,
    requestId: string,
  ): Promise<ExportResult> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    const dir = await mkdtemp(join(tmpdir(), 'qr-privacy-'));
    const path = join(dir, 'archive.json');
    const writer = new JsonArchiveWriter(path);
    const counts: Record<string, number> = {};
    const owned = { contactId, contact: { organizationId } };
    try {
      await writer.open();
      await writer.field('format', EXPORT_FORMAT);
      await writer.field('generatedAt', new Date().toISOString());
      await writer.field('organizationId', organizationId);
      await writer.field('contact', contact);
      const tags = await this.prisma.contactTagAssignment.findMany({
        where: owned,
        select: { assignedAt: true, tag: { select: { name: true } } },
        take: 1000,
      });
      await writer.field(
        'tags',
        tags.map((t) => ({ name: t.tag.name, assignedAt: t.assignedAt })),
      );
      counts.notes = await writer.array(
        'notes',
        paginateById(
          (c, take) => this.prisma.contactNote.findMany({ where: owned, ...page(c, take) }),
          EXPORT_BATCH_SIZE,
        ),
      );
      counts.consents = await writer.array(
        'consents',
        paginateById(
          (c, take) => this.prisma.consentRecord.findMany({ where: owned, ...page(c, take) }),
          EXPORT_BATCH_SIZE,
        ),
      );
      counts.conversations = await writer.array(
        'conversations',
        this.conversations(organizationId, contactId),
      );
      counts.messages = await writer.array('messages', this.messages(organizationId, contactId));
      counts.campaignRecipients = await writer.array(
        'campaignRecipients',
        this.campaignRecipients(organizationId, contactId),
      );
      counts.workflowExecutions = await writer.array(
        'workflowExecutions',
        this.executions(organizationId, contactId),
      );
      await writer.close();
      const fileKey = this.archiveKey(organizationId, requestId);
      const stored = await this.storage.putFile(fileKey, path, 'application/json');
      return { fileKey, size: stored.size, counts };
    } catch (error) {
      writer.destroy();
      throw error;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private conversations(organizationId: string, contactId: string) {
    return paginateById(
      (cursor, take) =>
        this.prisma.conversation.findMany({
          where: { organizationId, contactId },
          select: {
            id: true,
            channelId: true,
            status: true,
            subject: true,
            createdAt: true,
            lastMessageAt: true,
            resolvedAt: true,
          },
          ...page(cursor, take),
        }),
      EXPORT_BATCH_SIZE,
    );
  }

  private messages(organizationId: string, contactId: string) {
    return paginateById(
      (cursor, take) =>
        this.prisma.message.findMany({
          where: { organizationId, contactId },
          select: {
            id: true,
            conversationId: true,
            direction: true,
            type: true,
            status: true,
            body: true,
            payload: true,
            mediaKey: true,
            mediaMimeType: true,
            createdAt: true,
            sentAt: true,
            deliveredAt: true,
            readAt: true,
          },
          ...page(cursor, take),
        }),
      EXPORT_BATCH_SIZE,
    );
  }

  private campaignRecipients(organizationId: string, contactId: string) {
    return paginateById(
      (cursor, take) =>
        this.prisma.campaignRecipient.findMany({
          where: { contactId, campaign: { organizationId } },
          select: {
            id: true,
            campaignId: true,
            campaign: { select: { name: true } },
            status: true,
            variables: true,
            sentAt: true,
            deliveredAt: true,
            readAt: true,
            repliedAt: true,
            createdAt: true,
          },
          ...page(cursor, take),
        }),
      EXPORT_BATCH_SIZE,
    );
  }

  private executions(organizationId: string, contactId: string) {
    return paginateById(
      (cursor, take) =>
        this.prisma.workflowExecution.findMany({
          where: { organizationId, contactId },
          select: {
            id: true,
            workflowId: true,
            status: true,
            context: true,
            startedAt: true,
            finishedAt: true,
          },
          ...page(cursor, take),
        }),
      EXPORT_BATCH_SIZE,
    );
  }
}
