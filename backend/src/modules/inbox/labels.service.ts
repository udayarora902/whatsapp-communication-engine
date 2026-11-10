import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { ConversationAccessService } from './conversation-access.service';
import { CreateLabelDto, UpdateLabelDto } from './dto/labels.dto';

@Injectable()
export class LabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly events: DomainEventPublisher,
    private readonly audit: AuditService,
  ) {}

  list(organizationId: string) {
    return this.prisma.conversationLabel.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { assignments: true } } },
    });
  }

  async create(organizationId: string, dto: CreateLabelDto, principal: AuthPrincipal) {
    const existing = await this.prisma.conversationLabel.findUnique({
      where: { organizationId_name: { organizationId, name: dto.name } },
    });
    if (existing) {
      throw new ConflictDomainError('A label with this name already exists', { name: dto.name });
    }
    const label = await this.prisma.conversationLabel.create({
      data: { organizationId, name: dto.name, color: dto.color },
    });
    await this.audit.recordFor(principal, {
      action: 'conversation_label.created',
      resourceType: 'conversation_label',
      resourceId: label.id,
      metadata: { name: label.name },
    });
    return label;
  }

  async update(
    organizationId: string,
    labelId: string,
    dto: UpdateLabelDto,
    principal: AuthPrincipal,
  ) {
    const label = await this.require(organizationId, labelId);
    const updated = await this.prisma.conversationLabel.update({
      where: { id: label.id },
      data: { name: dto.name, color: dto.color },
    });
    await this.audit.recordFor(principal, {
      action: 'conversation_label.updated',
      resourceType: 'conversation_label',
      resourceId: label.id,
      metadata: { fields: Object.keys(dto) },
    });
    return updated;
  }

  async remove(organizationId: string, labelId: string, principal: AuthPrincipal): Promise<void> {
    const label = await this.require(organizationId, labelId);
    await this.prisma.conversationLabel.delete({ where: { id: label.id } });
    await this.audit.recordFor(principal, {
      action: 'conversation_label.deleted',
      resourceType: 'conversation_label',
      resourceId: label.id,
      metadata: { name: label.name },
    });
  }

  async addToConversation(
    organizationId: string,
    conversationId: string,
    labelIds: string[],
    principal: AuthPrincipal,
  ) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    await this.assertLabelsExist(organizationId, labelIds);
    await this.prisma.conversationLabelAssignment.createMany({
      data: labelIds.map((labelId) => ({ conversationId, labelId })),
      skipDuplicates: true,
    });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: { labelsAdded: labelIds },
    });
    return this.labelsOf(conversationId);
  }

  async removeFromConversation(
    organizationId: string,
    conversationId: string,
    labelIds: string[],
    principal: AuthPrincipal,
  ) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    await this.prisma.conversationLabelAssignment.deleteMany({
      where: { conversationId, labelId: { in: labelIds }, label: { organizationId } },
    });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: { labelsRemoved: labelIds },
    });
    return this.labelsOf(conversationId);
  }

  private async labelsOf(conversationId: string) {
    const rows = await this.prisma.conversationLabelAssignment.findMany({
      where: { conversationId },
      include: { label: { select: { id: true, name: true, color: true } } },
    });
    return rows.map((r) => r.label);
  }

  private async require(organizationId: string, labelId: string) {
    const label = await this.prisma.conversationLabel.findFirst({
      where: { id: labelId, organizationId },
    });
    if (!label) {
      throw new NotFoundDomainError('Label', labelId);
    }
    return label;
  }

  private async assertLabelsExist(organizationId: string, labelIds: string[]): Promise<void> {
    const found = await this.prisma.conversationLabel.findMany({
      where: { organizationId, id: { in: labelIds } },
      select: { id: true },
    });
    const known = new Set(found.map((l) => l.id));
    const missing = labelIds.filter((id) => !known.has(id));
    if (missing.length > 0) {
      throw new ValidationDomainError('Unknown labels', { labelIds: missing });
    }
  }
}
