import { Injectable } from '@nestjs/common';
import {
  CatalogSource,
  IntegrationProvider,
  IntegrationStatus,
  ProductCatalog,
} from '@prisma/client';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CatalogJobsService, EnqueuedJob } from './catalog-jobs.service';
import { CatalogService } from './catalog.service';
import {
  CreateCatalogDto,
  LinkMetaCatalogDto,
  ListCatalogsQueryDto,
  MetaSyncDto,
  UpdateCatalogDto,
} from './dto/catalog.dto';
import { MetaCatalogApi } from './meta/meta-catalog.api';

export type CatalogView = ProductCatalog & { productCount: number };

@Injectable()
export class CatalogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookup: CatalogService,
    private readonly jobs: CatalogJobsService,
    private readonly meta: MetaCatalogApi,
  ) {}

  async list(organizationId: string, query: ListCatalogsQueryDto): Promise<Paginated<CatalogView>> {
    const where = { organizationId };
    const [rows, total] = await Promise.all([
      this.prisma.productCatalog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: { _count: { select: { products: true } } },
      }),
      this.prisma.productCatalog.count({ where }),
    ]);
    return paginate(
      rows.map(({ _count, ...row }) => ({ ...row, productCount: _count.products })),
      total,
      query,
    );
  }

  async get(organizationId: string, id: string): Promise<CatalogView> {
    const row = await this.prisma.productCatalog.findFirst({
      where: { id, organizationId },
      include: { _count: { select: { products: true } } },
    });
    if (!row) {
      throw new NotFoundDomainError('Catalog', id);
    }
    const { _count, ...rest } = row;
    return { ...rest, productCount: _count.products };
  }

  async require(organizationId: string, id: string): Promise<ProductCatalog> {
    const row = await this.prisma.productCatalog.findFirst({ where: { id, organizationId } });
    if (!row) {
      throw new NotFoundDomainError('Catalog', id);
    }
    return row;
  }

  async create(organizationId: string, dto: CreateCatalogDto): Promise<CatalogView> {
    let integrationId: string | null = null;
    if (dto.source === CatalogSource.SHOPIFY) {
      if (!dto.integrationId) {
        throw new ValidationDomainError('integrationId is required for a SHOPIFY catalog');
      }
      const integration = await this.prisma.integration.findFirst({
        where: { id: dto.integrationId, organizationId, deletedAt: null },
        select: { id: true, provider: true, status: true },
      });
      if (!integration) {
        throw new NotFoundDomainError('Integration', dto.integrationId);
      }
      if (
        integration.provider !== IntegrationProvider.SHOPIFY ||
        integration.status !== IntegrationStatus.CONNECTED
      ) {
        throw new ValidationDomainError('integrationId must be a connected Shopify integration');
      }
      integrationId = integration.id;
    } else if (dto.integrationId) {
      throw new ValidationDomainError('integrationId is only allowed for SHOPIFY catalogs');
    }
    const row = await this.prisma.productCatalog.create({
      data: {
        organizationId,
        name: dto.name,
        source: dto.source,
        integrationId,
        currency: dto.currency ?? 'INR',
      },
    });
    return { ...row, productCount: 0 };
  }

  async update(organizationId: string, id: string, dto: UpdateCatalogDto): Promise<CatalogView> {
    await this.require(organizationId, id);
    await this.prisma.productCatalog.updateMany({
      where: { id, organizationId },
      data: { name: dto.name, currency: dto.currency },
    });
    await this.lookup.invalidate(id);
    return this.get(organizationId, id);
  }

  async linkMeta(
    organizationId: string,
    id: string,
    dto: LinkMetaCatalogDto,
  ): Promise<CatalogView> {
    await this.require(organizationId, id);
    const access = await this.meta.channelAccess(organizationId, dto.channelId);
    await this.meta.verifyCatalog(access.token, dto.metaCatalogId);
    await this.prisma.runInTransaction(async (tx) => {
      await tx.productCatalog.updateMany({
        where: { id, organizationId },
        data: { channelId: access.channelId, metaCatalogId: dto.metaCatalogId },
      });
      // A different Meta catalog has none of our items yet, so every product is created again.
      await tx.product.updateMany({
        where: { catalogId: id, organizationId },
        data: { metaSyncedAt: null },
      });
    });
    await this.lookup.invalidate(id);
    return this.get(organizationId, id);
  }

  async unlinkMeta(organizationId: string, id: string): Promise<CatalogView> {
    await this.require(organizationId, id);
    await this.prisma.productCatalog.updateMany({
      where: { id, organizationId },
      data: { channelId: null, metaCatalogId: null },
    });
    await this.lookup.invalidate(id);
    return this.get(organizationId, id);
  }

  // MANUAL catalogs and already unlinked synced catalogs are deleted with their products. A linked
  // SHOPIFY catalog is first soft deleted: it is detached from Shopify and Meta and its products
  // are deactivated, so nothing disappears from the store by accident.
  async remove(organizationId: string, id: string): Promise<{ deleted: boolean }> {
    const catalog = await this.require(organizationId, id);
    if (catalog.source !== CatalogSource.MANUAL && catalog.integrationId) {
      await this.prisma.runInTransaction(async (tx) => {
        await tx.productCatalog.updateMany({
          where: { id, organizationId },
          data: {
            integrationId: null,
            channelId: null,
            metaCatalogId: null,
            syncStatus: 'UNLINKED',
          },
        });
        await tx.product.updateMany({
          where: { catalogId: id, organizationId },
          data: { isActive: false },
        });
      });
      await this.lookup.invalidate(id);
      return { deleted: false };
    }
    await this.prisma.productCatalog.deleteMany({ where: { id, organizationId } });
    await this.lookup.invalidate(id);
    return { deleted: true };
  }

  async requestShopifySync(organizationId: string, id: string): Promise<EnqueuedJob> {
    const catalog = await this.require(organizationId, id);
    if (catalog.source !== CatalogSource.SHOPIFY || !catalog.integrationId) {
      throw new InvalidStateDomainError('Only a linked SHOPIFY catalog can be synced');
    }
    return this.jobs.enqueueShopifyFull(organizationId, id);
  }

  async requestMetaSync(
    organizationId: string,
    id: string,
    dto: MetaSyncDto,
  ): Promise<EnqueuedJob> {
    const catalog = await this.require(organizationId, id);
    if (!catalog.channelId || !catalog.metaCatalogId) {
      throw new InvalidStateDomainError('Link the catalog to a Meta catalog before syncing');
    }
    return this.jobs.enqueueMetaPush(organizationId, id, {
      isCatalogVisible: dto.isCatalogVisible ?? true,
      isCartEnabled: dto.isCartEnabled ?? true,
    });
  }
}
