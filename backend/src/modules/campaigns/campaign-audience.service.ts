import { Injectable } from '@nestjs/common';
import { Campaign, Contact, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ContactsService } from '../contacts/contacts.service';
import { SegmentsService } from '../segments/segments.service';
import { AUDIENCE_ESTIMATE_CAP, CampaignAudience } from './campaigns.contracts';
import { classifyRecipients } from './campaign-exclusions';
import { AssignmentPlan } from './ab/campaign-ab-config.service';
import { assignVariant } from './ab/campaign-ab-assignment';
import { RenderedVariables, VariableMapping, renderVariables } from './campaign-rendering';

export interface MaterializedBatch {
  eligible: number;
  skipped: number;
  created: number;
  // Eligible recipients the batch job sends now. Smaller than eligible when A/B holdout rows wait.
  sendable: number;
}

@Injectable()
export class CampaignAudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly segments: SegmentsService,
    private readonly contacts: ContactsService,
  ) {}

  iterate(
    organizationId: string,
    audience: CampaignAudience,
    batchSize: number,
  ): AsyncIterable<string[]> {
    return this.segments.resolveContactIds(organizationId, audience, {
      batchSize,
      excludeOptedOut: true,
    });
  }

  // The segments port only exposes iteration, so the estimate walks the audience up to a cap.
  // Exclusions (suppression, invalid phones) are not applied here; the number is an upper bound.
  async estimate(
    organizationId: string,
    audience: CampaignAudience,
  ): Promise<{ estimatedRecipients: number; capped: boolean }> {
    let total = 0;
    for await (const batch of this.iterate(organizationId, audience, 1000)) {
      total += batch.length;
      if (total >= AUDIENCE_ESTIMATE_CAP) {
        return { estimatedRecipients: AUDIENCE_ESTIMATE_CAP, capped: true };
      }
    }
    return { estimatedRecipients: total, capped: false };
  }

  async sampleContactIds(
    organizationId: string,
    audience: CampaignAudience,
    limit: number,
  ): Promise<string[]> {
    const ids: string[] = [];
    for await (const batch of this.iterate(organizationId, audience, Math.max(limit, 10))) {
      for (const id of batch) {
        ids.push(id);
        if (ids.length >= limit) {
          return ids;
        }
      }
    }
    return ids;
  }

  loadContacts(organizationId: string, contactIds: string[]): Promise<Contact[]> {
    if (contactIds.length === 0) {
      return Promise.resolve([]);
    }
    // Soft deleted contacts are loaded on purpose so they can be recorded as SKIPPED.
    return this.prisma.contact.findMany({ where: { id: { in: contactIds }, organizationId } });
  }

  async suppressedPhones(organizationId: string, phones: string[]): Promise<Set<string>> {
    if (phones.length === 0) {
      return new Set();
    }
    const rows = await this.prisma.suppressionEntry.findMany({
      where: { organizationId, phoneE164: { in: phones } },
      select: { phoneE164: true },
    });
    return new Set(rows.map((r) => r.phoneE164));
  }

  renderForContact(mapping: VariableMapping, contact: Contact): RenderedVariables {
    return renderVariables(mapping, this.contacts.buildTemplateContext(contact));
  }

  // Turns one batch of contact ids into campaign_recipients rows. Re-running for the same batch
  // is safe because of the unique (campaignId, contactId) constraint and skipDuplicates.
  // With an A/B plan every eligible contact is assigned deterministically: a variant (rendered with
  // that variant's mapping) or the holdout, which keeps PENDING with no variant and no variables.
  async materializeBatch(
    campaign: Campaign,
    contactIds: string[],
    batchNumber: number,
    abPlan: AssignmentPlan | null = null,
  ): Promise<MaterializedBatch> {
    const contacts = await this.loadContacts(campaign.organizationId, contactIds);
    const suppressed = await this.suppressedPhones(
      campaign.organizationId,
      contacts.map((c) => c.phoneE164),
    );
    const decisions = classifyRecipients(contacts, suppressed);
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const mapping = (campaign.variableMapping ?? {}) as VariableMapping;
    const variantMappings = new Map(
      (abPlan?.variants ?? []).map((v) => [v.key, v.variableMapping ?? mapping]),
    );
    let sendable = 0;
    const rows: Prisma.CampaignRecipientCreateManyInput[] = decisions.map((decision) => {
      const contact = byId.get(decision.contactId) as Contact;
      const variantKey =
        abPlan && !decision.skippedReason
          ? assignVariant(
              campaign.id,
              decision.contactId,
              abPlan.testAudiencePercent,
              abPlan.variants,
            )
          : null;
      const held = !!abPlan && !decision.skippedReason && variantKey === null;
      const rowMapping = variantKey ? (variantMappings.get(variantKey) ?? mapping) : mapping;
      const variables =
        decision.skippedReason || held ? {} : this.renderForContact(rowMapping, contact);
      sendable += decision.skippedReason || held ? 0 : 1;
      return {
        campaignId: campaign.id,
        contactId: decision.contactId,
        phoneE164: decision.phoneE164,
        batchNumber,
        status: decision.skippedReason ? 'SKIPPED' : 'PENDING',
        skippedReason: decision.skippedReason,
        variantKey,
        variables: variables as Prisma.InputJsonObject,
      };
    });
    const result =
      rows.length > 0
        ? await this.prisma.campaignRecipient.createMany({ data: rows, skipDuplicates: true })
        : { count: 0 };
    const skipped = decisions.filter((d) => d.skippedReason).length;
    return { eligible: decisions.length - skipped, skipped, created: result.count, sendable };
  }
}
