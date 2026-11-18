import { Injectable, Logger } from '@nestjs/common';
import { ActorType, DataRequestType, Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { paginateById } from './archive-writer';
import {
  anonymizedContactData,
  isErasedPhone,
  redactedCampaignRecipientData,
  redactedMessageData,
  SUPPRESSION_REASON_ERASURE,
  tenantMediaKeys,
} from './anonymizer';
import { EXPORT_BATCH_SIZE } from './privacy.constants';

export interface ErasureResult {
  alreadyErased: boolean;
  messagesRedacted: number;
  mediaDeleted: number;
  exportsDeleted: number;
}

const ERASURE_TX_TIMEOUT_MS = 120000;

@Injectable()
export class PrivacyErasureService {
  private readonly logger = new Logger(PrivacyErasureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  // Stored objects are deleted before the database transaction. Deleting a missing object is a
  // no-op, so a retry after a failed transaction repeats safely, while the reverse order could
  // leave orphaned media that no row points to anymore.
  async erase(
    organizationId: string,
    contactId: string,
    context: { requestId: string; requestedById: string | null },
  ): Promise<ErasureResult> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId },
      select: { id: true, phoneE164: true, erasedAt: true },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    if (contact.erasedAt) {
      return { alreadyErased: true, messagesRedacted: 0, mediaDeleted: 0, exportsDeleted: 0 };
    }
    const mediaDeleted = await this.deleteMedia(organizationId, contactId);
    const exportsDeleted = await this.deleteExports(organizationId, contactId);
    const now = new Date();
    const messagesRedacted = await this.prisma.runInTransaction(
      (tx) => this.anonymize(tx, organizationId, contact.id, contact.phoneE164, now),
      { timeout: ERASURE_TX_TIMEOUT_MS },
    );
    await this.audit.record({
      organizationId,
      actorUserId: context.requestedById,
      actorType: context.requestedById ? ActorType.USER : ActorType.SYSTEM,
      action: 'privacy.contact.erased',
      resourceType: 'contact',
      resourceId: contactId,
      metadata: { requestId: context.requestId, messagesRedacted, mediaDeleted, exportsDeleted },
    });
    return { alreadyErased: false, messagesRedacted, mediaDeleted, exportsDeleted };
  }

  private async anonymize(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contactId: string,
    originalPhone: string,
    now: Date,
  ): Promise<number> {
    const ownedByContact = { contactId, contact: { organizationId } };
    await tx.contact.updateMany({
      where: { id: contactId, organizationId },
      data: anonymizedContactData(contactId, now),
    });
    const messages = await tx.message.updateMany({
      where: { organizationId, contactId },
      data: redactedMessageData(),
    });
    await tx.messageEvent.updateMany({
      where: { message: { organizationId, contactId } },
      data: { payload: Prisma.DbNull },
    });
    await tx.contactNote.deleteMany({ where: ownedByContact });
    await tx.contactTagAssignment.deleteMany({ where: ownedByContact });
    // Consent history is kept as proof of what the business was allowed to do, minus evidence
    // payloads that may embed message text or identifiers.
    await tx.consentRecord.updateMany({ where: ownedByContact, data: { evidence: Prisma.DbNull } });
    await tx.conversationNote.deleteMany({
      where: { conversation: { organizationId, contactId } },
    });
    await tx.conversation.updateMany({
      where: { organizationId, contactId },
      data: { subject: null, metadata: {} },
    });
    await tx.campaignRecipient.updateMany({
      where: { contactId, campaign: { organizationId } },
      data: redactedCampaignRecipientData(contactId),
    });
    await tx.workflowExecution.updateMany({
      where: { organizationId, contactId },
      data: { context: {}, triggerEvent: { erased: true } },
    });
    // AI tool calls and flow answers can quote what the customer said; survey comments are free text.
    await tx.aiRun.updateMany({
      where: { organizationId, conversation: { contactId } },
      data: { toolCalls: [], retrievedChunkIds: [] },
    });
    await tx.flowResponse.updateMany({
      where: { organizationId, contactId },
      data: { response: { erased: true } },
    });
    await tx.csatResponse.updateMany({
      where: { organizationId, contactId },
      data: { comment: null },
    });
    // Legal basis: the original E.164 number stays on the suppression list so the business never
    // contacts this person again. Honoring an objection or erasure request requires remembering
    // who objected (GDPR Art. 17(3)(b) and 21, DPDP Act 2023 s.12 read with s.8(7)); the entry
    // holds only the number and a reason code, with no name, history or content.
    if (!isErasedPhone(originalPhone)) {
      await tx.suppressionEntry.upsert({
        where: { organizationId_phoneE164: { organizationId, phoneE164: originalPhone } },
        create: { organizationId, phoneE164: originalPhone, reason: SUPPRESSION_REASON_ERASURE },
        update: {},
      });
    }
    return messages.count;
  }

  private async deleteMedia(organizationId: string, contactId: string): Promise<number> {
    let deleted = 0;
    const batches = paginateById(
      (cursor, take) =>
        this.prisma.message.findMany({
          where: { organizationId, contactId, mediaKey: { not: null } },
          select: { id: true, mediaKey: true },
          take,
          orderBy: { id: 'asc' },
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        }),
      EXPORT_BATCH_SIZE,
    );
    for await (const rows of batches) {
      for (const key of tenantMediaKeys(
        organizationId,
        rows.map((r) => r.mediaKey),
      )) {
        await this.storage.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  // Earlier export archives contain the same personal data and must not outlive the erasure.
  private async deleteExports(organizationId: string, contactId: string): Promise<number> {
    const exports = await this.prisma.dataRequest.findMany({
      where: {
        organizationId,
        contactId,
        type: DataRequestType.EXPORT,
        resultFileKey: { not: null },
      },
      select: { id: true, resultFileKey: true },
      take: 500,
    });
    const keys = tenantMediaKeys(
      organizationId,
      exports.map((e) => e.resultFileKey),
    );
    for (const key of keys) {
      await this.storage.delete(key);
    }
    if (exports.length > 0) {
      await this.prisma.dataRequest.updateMany({
        where: { organizationId, id: { in: exports.map((e) => e.id) } },
        data: { resultFileKey: null },
      });
      this.logger.log(`Removed ${keys.length} export archives for an erased contact`);
    }
    return keys.length;
  }
}
