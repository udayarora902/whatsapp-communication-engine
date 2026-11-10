import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotFoundDomainError, ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import {
  NotificationPreferences,
  isUnmutableType,
  readPreferences,
} from './notification-preferences';

@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(organizationId: string, userId: string): Promise<NotificationPreferences> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return readPreferences(org.settings, userId);
  }

  // The merge runs in SQL so concurrent writers to other settings keys or other users are kept.
  async set(
    organizationId: string,
    userId: string,
    input: NotificationPreferences,
  ): Promise<NotificationPreferences> {
    const blocked = input.emailDisabledTypes.filter(isUnmutableType);
    if (blocked.length > 0) {
      throw new ValidationDomainError('Security notifications cannot be disabled', {
        types: blocked,
      });
    }
    const prefs: NotificationPreferences = {
      emailDisabledTypes: Array.from(new Set(input.emailDisabledTypes)),
    };
    const updated = await this.prisma.$executeRaw(Prisma.sql`
      UPDATE organizations
      SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
        'notificationPreferences',
        COALESCE(settings->'notificationPreferences', '{}'::jsonb)
          || jsonb_build_object(${userId}::text, ${JSON.stringify(prefs)}::jsonb)
      )
      WHERE id = ${organizationId}::uuid`);
    if (updated === 0) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return prefs;
  }
}
