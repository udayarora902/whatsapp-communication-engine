import { Injectable } from '@nestjs/common';
import { Prisma, SuppressionEntry } from '@prisma/client';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';
import { normalizeContactPhone } from './contact-phone';
import { ListSuppressionsQueryDto } from './dto/consent.dto';

@Injectable()
export class SuppressionService {
  constructor(private readonly prisma: PrismaService) {}

  async isSuppressed(organizationId: string, phoneE164: string): Promise<boolean> {
    const entry = await this.prisma.suppressionEntry.findFirst({
      where: { organizationId, phoneE164 },
      select: { id: true },
    });
    return entry !== null;
  }

  // Campaign and segment code filter whole batches, so one query answers for many phones.
  async filterSuppressed(organizationId: string, phones: string[]): Promise<Set<string>> {
    if (phones.length === 0) {
      return new Set();
    }
    const entries = await this.prisma.suppressionEntry.findMany({
      where: { organizationId, phoneE164: { in: phones } },
      select: { phoneE164: true },
    });
    return new Set(entries.map((e) => e.phoneE164));
  }

  async list(
    organizationId: string,
    query: ListSuppressionsQueryDto,
  ): Promise<Paginated<SuppressionEntry>> {
    const where: Prisma.SuppressionEntryWhereInput = {
      organizationId,
      phoneE164: query.search ? { contains: query.search } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.suppressionEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.suppressionEntry.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async add(
    organizationId: string,
    phone: string,
    reason: string,
    defaultCountry?: string,
    tx?: TransactionClient,
  ): Promise<SuppressionEntry> {
    const phoneE164 = normalizeContactPhone(phone, defaultCountry);
    const client = tx ?? this.prisma;
    return client.suppressionEntry.upsert({
      where: { organizationId_phoneE164: { organizationId, phoneE164 } },
      create: { organizationId, phoneE164, reason },
      update: { reason },
    });
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const entry = await this.prisma.suppressionEntry.findFirst({ where: { id, organizationId } });
    if (!entry) {
      throw new NotFoundDomainError('Suppression entry', id);
    }
    await this.prisma.suppressionEntry.delete({ where: { id: entry.id } });
  }

  async removeByPhone(
    organizationId: string,
    phoneE164: string,
    tx?: TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.suppressionEntry.deleteMany({ where: { organizationId, phoneE164 } });
  }
}
