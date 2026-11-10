import { Injectable, Logger } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PaginationQueryDto, paginate } from '../../common/dto/pagination.dto';
import { AuthPrincipal } from '../../common/types/auth-principal';

export interface AuditEntry {
  organizationId?: string | null;
  actorUserId?: string | null;
  actorType?: ActorType;
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

const SENSITIVE_KEYS = /password|secret|token|authorization|ciphertext|apikey|api_key/i;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          organizationId: entry.organizationId ?? null,
          actorUserId: entry.actorUserId ?? null,
          actorType: entry.actorType ?? (entry.actorUserId ? ActorType.USER : ActorType.SYSTEM),
          actorId: entry.actorId ?? null,
          action: entry.action,
          resourceType: entry.resourceType,
          resourceId: entry.resourceId ?? null,
          metadata: this.scrub(entry.metadata ?? {}) as Prisma.InputJsonValue,
          ipAddress: entry.ipAddress?.slice(0, 64),
          userAgent: entry.userAgent?.slice(0, 255),
        },
      });
    } catch (error) {
      this.logger.error(`Failed to write audit log for ${entry.action}: ${(error as Error).message}`);
    }
  }

  recordFor(principal: AuthPrincipal, entry: Omit<AuditEntry, 'actorUserId' | 'actorType' | 'actorId'>): Promise<void> {
    return this.record({
      ...entry,
      organizationId: entry.organizationId ?? principal.organizationId,
      actorUserId: principal.userId,
      actorType: principal.actorType,
      actorId: principal.apiKeyId ?? principal.userId,
    });
  }

  async list(organizationId: string, query: PaginationQueryDto, filters: { resourceType?: string; action?: string }) {
    const where: Prisma.AuditLogWhereInput = {
      organizationId,
      resourceType: filters.resourceType,
      action: filters.action ? { startsWith: filters.action } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: { actorUser: { select: { id: true, fullName: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  private scrub(value: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEYS.test(key)) {
        out[key] = '[REDACTED]';
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        out[key] = this.scrub(val as Record<string, unknown>);
      } else {
        out[key] = val;
      }
    }
    return out;
  }
}
