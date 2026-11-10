import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { UpdateInboxSettingsDto } from './dto/inbox-settings.dto';
import { mergeInboxSettings, readInboxSettings } from './inbox-settings.util';
import { InboxSettings, toJson } from './inbox.types';

@Injectable()
export class InboxSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string): Promise<InboxSettings> {
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { settings: true },
    });
    if (!organization) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return readInboxSettings(organization.settings);
  }

  async update(
    organizationId: string,
    dto: UpdateInboxSettingsDto,
    principal: AuthPrincipal,
  ): Promise<InboxSettings> {
    const current = await this.get(organizationId);
    const next: InboxSettings = {
      defaultTeamId:
        dto.defaultTeamId === undefined ? current.defaultTeamId : (dto.defaultTeamId ?? null),
      assignmentRules:
        dto.assignmentRules === undefined
          ? current.assignmentRules
          : dto.assignmentRules.map((r) => ({
              teamId: r.teamId,
              channelId: r.channelId,
              keyword: r.keyword,
              strategy: r.strategy,
            })),
      firstResponseSlaMinutes:
        dto.firstResponseSlaMinutes === undefined
          ? current.firstResponseSlaMinutes
          : (dto.firstResponseSlaMinutes ?? null),
      resolutionSlaMinutes:
        dto.resolutionSlaMinutes === undefined
          ? current.resolutionSlaMinutes
          : (dto.resolutionSlaMinutes ?? null),
    };
    await this.assertTeamsExist(organizationId, next);
    // The whole settings document is rewritten inside a transaction so a concurrent save of other
    // settings keys is not clobbered by a stale read.
    await this.prisma.runInTransaction(async (tx) => {
      const organization = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { settings: true },
      });
      await tx.organization.update({
        where: { id: organizationId },
        data: { settings: toJson(mergeInboxSettings(organization.settings, next)) },
      });
    });
    await this.audit.recordFor(principal, {
      action: 'inbox.settings_updated',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { fields: Object.keys(dto) },
    });
    return next;
  }

  private async assertTeamsExist(organizationId: string, settings: InboxSettings): Promise<void> {
    const teamIds = new Set<string>(settings.assignmentRules.map((r) => r.teamId));
    if (settings.defaultTeamId) {
      teamIds.add(settings.defaultTeamId);
    }
    if (teamIds.size === 0) {
      return;
    }
    const teams = await this.prisma.team.findMany({
      where: { organizationId, id: { in: [...teamIds] } },
      select: { id: true },
    });
    const known = new Set(teams.map((t) => t.id));
    const missing = [...teamIds].filter((id) => !known.has(id));
    if (missing.length > 0) {
      throw new ValidationDomainError('Some teams referenced in inbox settings do not exist', {
        teamIds: missing,
      });
    }
  }
}
