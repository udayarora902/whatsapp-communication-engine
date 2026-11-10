import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainError } from '../../common/errors/domain.errors';

export type IdempotencyState =
  | { kind: 'new'; id: string }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'in_progress' };

const TTL_MS = 24 * 3600 * 1000;
const STALE_LOCK_MS = 60 * 1000;

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async begin(organizationId: string, scope: string, key: string, body: unknown): Promise<IdempotencyState> {
    const requestHash = createHash('sha256').update(JSON.stringify(body ?? {})).digest('hex');
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { organizationId_scope_key: { organizationId, scope, key } },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new DomainError('IDEMPOTENCY_MISMATCH', 'Idempotency key reused with a different payload', HttpStatus.UNPROCESSABLE_ENTITY);
      }
      if (existing.completedAt && existing.responseStatus) {
        return { kind: 'replay', status: existing.responseStatus, body: existing.responseBody };
      }
      if (existing.lockedAt.getTime() > Date.now() - STALE_LOCK_MS) {
        return { kind: 'in_progress' };
      }
      await this.prisma.idempotencyKey.update({ where: { id: existing.id }, data: { lockedAt: new Date() } });
      return { kind: 'new', id: existing.id };
    }
    try {
      const created = await this.prisma.idempotencyKey.create({
        data: { organizationId, scope, key, requestHash, expiresAt: new Date(Date.now() + TTL_MS) },
      });
      return { kind: 'new', id: created.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { kind: 'in_progress' };
      }
      throw error;
    }
  }

  async complete(id: string, status: number, body: unknown): Promise<void> {
    await this.prisma.idempotencyKey.update({
      where: { id },
      data: { completedAt: new Date(), responseStatus: status, responseBody: (body ?? null) as Prisma.InputJsonValue },
    });
  }

  async abandon(id: string): Promise<void> {
    await this.prisma.idempotencyKey.delete({ where: { id } }).catch(() => undefined);
  }

  async purgeExpired(): Promise<number> {
    const result = await this.prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return result.count;
  }
}
