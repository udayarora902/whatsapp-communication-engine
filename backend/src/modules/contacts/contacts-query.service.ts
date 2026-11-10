import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ContactAttributesService } from './contact-attributes.service';
import {
  buildContactWhere,
  CONTACT_LIST_INCLUDE,
  ContactFilters,
  ContactWithTags,
  presentContact,
} from './contact-filters';
import { ListContactsQueryDto } from './dto/contacts.dto';

export type PresentedContact = ReturnType<typeof presentContact>;

@Injectable()
export class ContactsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attributes: ContactAttributesService,
  ) {}

  async buildWhere(
    organizationId: string,
    filters: ContactFilters,
  ): Promise<Prisma.ContactWhereInput> {
    const definitions = filters.attributeKey
      ? await this.attributes.listCached(organizationId)
      : [];
    return buildContactWhere(organizationId, filters, definitions);
  }

  async list(
    organizationId: string,
    query: ListContactsQueryDto,
  ): Promise<Paginated<PresentedContact>> {
    const where = await this.buildWhere(organizationId, query);
    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const [items, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        include: CONTACT_LIST_INCLUDE,
      }),
      this.prisma.contact.count({ where }),
    ]);
    return paginate(items.map(presentContact), total, query);
  }

  count(organizationId: string, filters: ContactFilters): Promise<number> {
    return this.buildWhere(organizationId, filters).then((where) =>
      this.prisma.contact.count({ where }),
    );
  }

  // Export and other long scans walk the table by id so each query stays index friendly and
  // bounded regardless of how many contacts the organization has.
  async *iterateByIdCursor(
    where: Prisma.ContactWhereInput,
    options: { batchSize?: number; maxRows?: number } = {},
  ): AsyncGenerator<ContactWithTags[]> {
    const batchSize = Math.min(Math.max(options.batchSize ?? 1000, 1), 2000);
    let cursor: string | undefined;
    let emitted = 0;
    for (;;) {
      const remaining = options.maxRows !== undefined ? options.maxRows - emitted : batchSize;
      if (remaining <= 0) {
        return;
      }
      const batch = await this.prisma.contact.findMany({
        where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
        orderBy: { id: 'asc' },
        take: Math.min(batchSize, remaining),
        include: CONTACT_LIST_INCLUDE,
      });
      if (batch.length === 0) {
        return;
      }
      emitted += batch.length;
      cursor = batch[batch.length - 1].id;
      yield batch;
      if (batch.length < batchSize) {
        return;
      }
    }
  }
}
