import { Injectable } from '@nestjs/common';
import { Contact, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';

export interface MergeResult {
  primary: Contact;
  secondaryId: string;
  moved: Record<string, number>;
}

const FILLABLE_FIELDS = [
  'email',
  'firstName',
  'lastName',
  'fullName',
  'externalId',
  'locale',
  'timezone',
  'city',
  'country',
  'waId',
] as const;

@Injectable()
export class ContactMergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  // The secondary record's history is moved onto the primary and the secondary is soft deleted.
  // Primary values win; blanks on the primary are filled from the secondary.
  async merge(
    organizationId: string,
    primaryId: string,
    secondaryId: string,
  ): Promise<MergeResult> {
    if (primaryId === secondaryId) {
      throw new ValidationDomainError('Primary and secondary contact must differ');
    }
    const [primary, secondary] = await Promise.all([
      this.prisma.contact.findFirst({ where: { id: primaryId, organizationId, deletedAt: null } }),
      this.prisma.contact.findFirst({
        where: { id: secondaryId, organizationId, deletedAt: null },
      }),
    ]);
    if (!primary) {
      throw new NotFoundDomainError('Contact', primaryId);
    }
    if (!secondary) {
      throw new NotFoundDomainError('Contact', secondaryId);
    }
    const result = await this.prisma.runInTransaction(
      async (tx) => {
        const moved: Record<string, number> = {};
        moved.messages = (
          await tx.message.updateMany({
            where: { contactId: secondary.id, organizationId },
            data: { contactId: primary.id },
          })
        ).count;
        moved.conversations = (
          await tx.conversation.updateMany({
            where: { contactId: secondary.id, organizationId },
            data: { contactId: primary.id },
          })
        ).count;
        moved.notes = (
          await tx.contactNote.updateMany({
            where: { contactId: secondary.id },
            data: { contactId: primary.id },
          })
        ).count;
        moved.consents = (
          await tx.consentRecord.updateMany({
            where: { contactId: secondary.id },
            data: { contactId: primary.id },
          })
        ).count;
        moved.executions = (
          await tx.workflowExecution.updateMany({
            where: { contactId: secondary.id, organizationId },
            data: { contactId: primary.id },
          })
        ).count;
        moved.campaignRecipients = await this.moveCampaignRecipients(tx, primary.id, secondary.id);
        moved.tags = await this.moveTags(tx, primary.id, secondary.id);

        // The external id is unique per organization, so it must leave the secondary before it can be adopted.
        const fill = this.fillFrom(primary, secondary);
        await tx.contact.update({
          where: { id: secondary.id },
          data: {
            deletedAt: new Date(),
            externalId: null,
            attributes: secondary.attributes as Prisma.InputJsonValue,
          },
        });
        const updatedPrimary = await tx.contact.update({
          where: { id: primary.id },
          data: {
            ...fill,
            attributes: {
              ...(secondary.attributes as object),
              ...(primary.attributes as object),
            } as Prisma.InputJsonValue,
            orderCount: primary.orderCount + secondary.orderCount,
            lifetimeValue: primary.lifetimeValue.add(secondary.lifetimeValue),
            lastMessageAt: laterOf(primary.lastMessageAt, secondary.lastMessageAt),
            lastSeenAt: laterOf(primary.lastSeenAt, secondary.lastSeenAt),
            lastOrderAt: laterOf(primary.lastOrderAt, secondary.lastOrderAt),
            lastOrderId: primary.lastOrderId ?? secondary.lastOrderId,
            optedInAt: primary.optedInAt ?? secondary.optedInAt,
          },
        });
        return { primary: updatedPrimary, secondaryId: secondary.id, moved };
      },
      { timeout: 60000 },
    );
    this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, {
      contactId: primary.id,
      changedFields: ['merge'],
      mergedContactId: secondary.id,
    });
    return result;
  }

  private async moveCampaignRecipients(
    tx: TransactionClient,
    primaryId: string,
    secondaryId: string,
  ): Promise<number> {
    const primaryCampaigns = await tx.campaignRecipient.findMany({
      where: { contactId: primaryId },
      select: { campaignId: true },
      take: 5000,
    });
    const taken = primaryCampaigns.map((r) => r.campaignId);
    if (taken.length > 0) {
      await tx.campaignRecipient.deleteMany({
        where: { contactId: secondaryId, campaignId: { in: taken } },
      });
    }
    const moved = await tx.campaignRecipient.updateMany({
      where: { contactId: secondaryId },
      data: { contactId: primaryId },
    });
    return moved.count;
  }

  private async moveTags(
    tx: TransactionClient,
    primaryId: string,
    secondaryId: string,
  ): Promise<number> {
    const existing = await tx.contactTagAssignment.findMany({
      where: { contactId: primaryId },
      select: { tagId: true },
    });
    const taken = existing.map((a) => a.tagId);
    if (taken.length > 0) {
      await tx.contactTagAssignment.deleteMany({
        where: { contactId: secondaryId, tagId: { in: taken } },
      });
    }
    const moved = await tx.contactTagAssignment.updateMany({
      where: { contactId: secondaryId },
      data: { contactId: primaryId },
    });
    return moved.count;
  }

  private fillFrom(primary: Contact, secondary: Contact): Prisma.ContactUncheckedUpdateInput {
    const data: Prisma.ContactUncheckedUpdateInput = {};
    for (const field of FILLABLE_FIELDS) {
      if ((primary[field] === null || primary[field] === '') && secondary[field]) {
        data[field] = secondary[field];
      }
    }
    return data;
  }
}

function laterOf(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}
