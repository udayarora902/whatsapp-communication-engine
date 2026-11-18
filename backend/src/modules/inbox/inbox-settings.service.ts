import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { BusinessHours, isValidTimezone } from './business-hours';
import { UpdateInboxSettingsDto } from './dto/inbox-settings.dto';
import { effectiveBusinessHours } from './inbox-automation-settings';
import { mergeInboxSettings, readInboxSettings } from './inbox-settings.util';
import { InboxSettings, toJson } from './inbox.types';

export interface InboxSettingsView extends Omit<InboxSettings, 'businessHours'> {
  businessHours: BusinessHours | null;
}

function pick<T>(value: T | undefined, current: T): T {
  return value === undefined ? current : value;
}

@Injectable()
export class InboxSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // The business hours timezone is resolved to the organization timezone when it was not set.
  async get(organizationId: string): Promise<InboxSettingsView> {
    const { settings, timezone } = await this.load(organizationId);
    return { ...settings, businessHours: effectiveBusinessHours(settings.businessHours, timezone) };
  }

  async update(
    organizationId: string,
    dto: UpdateInboxSettingsDto,
    principal: AuthPrincipal,
  ): Promise<InboxSettingsView> {
    const { settings: current, timezone } = await this.load(organizationId);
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
      ...this.automationFrom(dto, current),
    };
    this.assertAutomation(next);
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
    return { ...next, businessHours: effectiveBusinessHours(next.businessHours, timezone) };
  }

  private async load(
    organizationId: string,
  ): Promise<{ settings: InboxSettings; timezone: string }> {
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { settings: true, timezone: true },
    });
    if (!organization) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return { settings: readInboxSettings(organization.settings), timezone: organization.timezone };
  }

  // Nested blocks are merged field by field so a client can toggle one flag without resending the
  // rest. Business hours are replaced as a whole because a partial weekly schedule is ambiguous.
  private automationFrom(
    dto: UpdateInboxSettingsDto,
    current: InboxSettings,
  ): Omit<
    InboxSettings,
    'defaultTeamId' | 'assignmentRules' | 'firstResponseSlaMinutes' | 'resolutionSlaMinutes'
  > {
    const hours = dto.businessHours;
    const away = dto.awayMessage;
    const greeting = dto.greetingMessage;
    const csat = dto.csat;
    return {
      businessHours:
        hours === undefined
          ? current.businessHours
          : hours === null
            ? null
            : {
                timezone: hours.timezone ?? null,
                weekly: Object.fromEntries(
                  Object.entries(hours.weekly ?? {})
                    .filter(([, list]) => Array.isArray(list) && list.length > 0)
                    .map(([day, list]) => [
                      day,
                      (list as Array<{ open: string; close: string }>).map((i) => ({
                        open: i.open,
                        close: i.close,
                      })),
                    ]),
                ),
                holidays: (hours.holidays ?? []).map((h) => ({ date: h.date, name: h.name })),
              },
      awayMessage: away
        ? {
            enabled: away.enabled,
            text: pick(away.text, current.awayMessage.text),
            cooldownMinutes: pick(away.cooldownMinutes, current.awayMessage.cooldownMinutes),
            skipWhenAgentOnline: pick(
              away.skipWhenAgentOnline,
              current.awayMessage.skipWhenAgentOnline,
            ),
          }
        : current.awayMessage,
      greetingMessage: greeting
        ? { enabled: greeting.enabled, text: pick(greeting.text, current.greetingMessage.text) }
        : current.greetingMessage,
      autoReplySkipIfHumanActiveMinutes: pick(
        dto.autoReplySkipIfHumanActiveMinutes,
        current.autoReplySkipIfHumanActiveMinutes,
      ),
      csat: csat
        ? {
            enabled: csat.enabled,
            sendOnResolve: pick(csat.sendOnResolve, current.csat.sendOnResolve),
            delayMinutes: pick(csat.delayMinutes, current.csat.delayMinutes),
            question: pick(csat.question, current.csat.question),
            scale: pick(csat.scale, current.csat.scale),
            commentPrompt:
              csat.commentPrompt === undefined
                ? current.csat.commentPrompt
                : csat.commentPrompt?.trim() || null,
            expiresAfterHours: pick(csat.expiresAfterHours, current.csat.expiresAfterHours),
            excludeTeamIds: pick(csat.excludeTeamIds, current.csat.excludeTeamIds),
          }
        : current.csat,
    };
  }

  private assertAutomation(settings: InboxSettings): void {
    const timezone = settings.businessHours?.timezone;
    if (timezone && !isValidTimezone(timezone)) {
      throw new ValidationDomainError('Unknown business hours timezone', { timezone });
    }
    if (settings.awayMessage.enabled && !settings.awayMessage.text.trim()) {
      throw new ValidationDomainError('An enabled away message needs text');
    }
    if (settings.greetingMessage.enabled && !settings.greetingMessage.text.trim()) {
      throw new ValidationDomainError('An enabled greeting message needs text');
    }
  }

  private async assertTeamsExist(organizationId: string, settings: InboxSettings): Promise<void> {
    const teamIds = new Set<string>(settings.assignmentRules.map((r) => r.teamId));
    if (settings.defaultTeamId) {
      teamIds.add(settings.defaultTeamId);
    }
    settings.csat.excludeTeamIds.forEach((id) => teamIds.add(id));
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
