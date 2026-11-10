import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UpdateRetentionSettingsDto } from './dto/retention-settings.dto';
import {
  MESSAGES_DAYS_MAX,
  MESSAGES_DAYS_MIN,
  PlatformRetention,
  readOrganizationRetention,
} from './retention-policy';
import { RetentionService } from './retention.service';

export interface RetentionSettingsView {
  messagesDays: number;
  messagesDaysOverride: number | null;
  bounds: { messagesDays: { min: number; max: number } };
  platformDefaults: PlatformRetention;
}

@Injectable()
export class RetentionSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retention: RetentionService,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string): Promise<RetentionSettingsView> {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    const override = readOrganizationRetention(org.settings).messagesDays ?? null;
    const defaults = this.retention.platformRetention();
    return {
      messagesDays: override ?? defaults.messagesDays,
      messagesDaysOverride: override,
      bounds: { messagesDays: { min: MESSAGES_DAYS_MIN, max: MESSAGES_DAYS_MAX } },
      platformDefaults: defaults,
    };
  }

  // The merge runs in SQL so concurrent writers to other settings keys are never clobbered.
  async update(
    principal: AuthPrincipal,
    organizationId: string,
    dto: UpdateRetentionSettingsDto,
  ): Promise<RetentionSettingsView> {
    const before = await this.get(organizationId);
    if (dto.messagesDays === null) {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE organizations
        SET settings = settings || jsonb_build_object(
          'retention', COALESCE(settings->'retention', '{}'::jsonb) - 'messagesDays'
        )
        WHERE id = ${organizationId}::uuid`);
    } else {
      const patch = JSON.stringify({ messagesDays: dto.messagesDays });
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE organizations
        SET settings = settings || jsonb_build_object(
          'retention', COALESCE(settings->'retention', '{}'::jsonb) || ${patch}::jsonb
        )
        WHERE id = ${organizationId}::uuid`);
    }
    await this.audit.recordFor(principal, {
      action: 'settings.retention.updated',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { from: before.messagesDaysOverride, to: dto.messagesDays },
    });
    return this.get(organizationId);
  }
}
