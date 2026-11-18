import { Injectable } from '@nestjs/common';
import { CatalogSource, Prisma, Product, ProductCatalog } from '@prisma/client';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { chunk } from './catalog-money';
import { CatalogService } from './catalog.service';
import { CatalogReadOnlyError } from './catalog.errors';
import { CatalogsService } from './catalogs.service';
import {
  BulkUpsertProductsDto,
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/product.dto';

const UPSERT_CHUNK = 200;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogs: CatalogsService,
    private readonly lookup: CatalogService,
  ) {}

  async list(
    organizationId: string,
    catalogId: string,
    query: ListProductsQueryDto,
  ): Promise<Paginated<Product>> {
    await this.catalogs.require(organizationId, catalogId);
    const where: Prisma.ProductWhereInput = { organizationId, catalogId };
    if (query.search) {
      const contains = { contains: query.search, mode: 'insensitive' as const };
      where.OR = [{ title: contains }, { retailerId: contains }, { brand: contains }];
    }
    if (query.availability) {
      where.availability = query.availability;
    }
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.minPriceMinor !== undefined || query.maxPriceMinor !== undefined) {
      where.priceMinor = { gte: query.minPriceMinor, lte: query.maxPriceMinor };
    }
    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async get(organizationId: string, catalogId: string, productId: string): Promise<Product> {
    const row = await this.prisma.product.findFirst({
      where: { id: productId, catalogId, organizationId },
    });
    if (!row) {
      throw new NotFoundDomainError('Product', productId);
    }
    return row;
  }

  async create(organizationId: string, catalogId: string, dto: CreateProductDto): Promise<Product> {
    const catalog = await this.requireManual(organizationId, catalogId);
    assertSalePrice(dto.priceMinor, dto.salePriceMinor);
    const existing = await this.prisma.product.findFirst({
      where: { catalogId, organizationId, retailerId: dto.retailerId },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictDomainError('A product with this retailerId already exists', {
        retailerId: dto.retailerId,
      });
    }
    const row = await this.prisma.product.create({
      data: { ...productData(dto, catalog), organizationId, catalogId },
    });
    await this.lookup.invalidate(catalogId);
    return row;
  }

  async update(
    organizationId: string,
    catalogId: string,
    productId: string,
    dto: UpdateProductDto,
  ): Promise<Product> {
    const catalog = await this.catalogs.require(organizationId, catalogId);
    const current = await this.get(organizationId, catalogId, productId);
    if (catalog.source !== CatalogSource.MANUAL) {
      const keys = Object.keys(dto).filter(
        (key) => dto[key as keyof UpdateProductDto] !== undefined,
      );
      if (keys.some((key) => key !== 'isActive')) {
        throw new CatalogReadOnlyError();
      }
    }
    assertSalePrice(
      dto.priceMinor ?? current.priceMinor,
      dto.salePriceMinor === undefined ? current.salePriceMinor : dto.salePriceMinor,
    );
    await this.prisma.product.updateMany({
      where: { id: productId, catalogId, organizationId },
      data: dto,
    });
    await this.lookup.invalidate(catalogId);
    return this.get(organizationId, catalogId, productId);
  }

  async remove(organizationId: string, catalogId: string, productId: string): Promise<void> {
    await this.requireManual(organizationId, catalogId);
    const result = await this.prisma.product.deleteMany({
      where: { id: productId, catalogId, organizationId },
    });
    if (result.count === 0) {
      throw new NotFoundDomainError('Product', productId);
    }
    await this.lookup.invalidate(catalogId);
  }

  async bulkUpsert(
    organizationId: string,
    catalogId: string,
    dto: BulkUpsertProductsDto,
  ): Promise<{ created: number; updated: number }> {
    const catalog = await this.requireManual(organizationId, catalogId);
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const product of dto.products) {
      assertSalePrice(product.priceMinor, product.salePriceMinor);
      if (seen.has(product.retailerId)) {
        duplicates.add(product.retailerId);
      }
      seen.add(product.retailerId);
    }
    if (duplicates.size > 0) {
      throw new ValidationDomainError('retailerId must be unique within the request', {
        duplicates: [...duplicates].slice(0, 50),
      });
    }
    const existing = await this.prisma.product.findMany({
      where: { catalogId, organizationId, retailerId: { in: [...seen] } },
      select: { retailerId: true },
    });
    const existingIds = new Set(existing.map((row) => row.retailerId));
    for (const slice of chunk(dto.products, UPSERT_CHUNK)) {
      await this.prisma.$transaction(
        slice.map((product) => {
          const data = productData(product, catalog);
          return this.prisma.product.upsert({
            where: { catalogId_retailerId: { catalogId, retailerId: product.retailerId } },
            create: { ...data, organizationId, catalogId },
            update: data,
          });
        }),
      );
    }
    await this.lookup.invalidate(catalogId);
    return { created: seen.size - existingIds.size, updated: existingIds.size };
  }

  private async requireManual(organizationId: string, catalogId: string): Promise<ProductCatalog> {
    const catalog = await this.catalogs.require(organizationId, catalogId);
    if (catalog.source !== CatalogSource.MANUAL) {
      throw new CatalogReadOnlyError('Products of a synced catalog are managed by its source');
    }
    return catalog;
  }
}

function assertSalePrice(priceMinor: number, salePriceMinor: number | null | undefined): void {
  if (salePriceMinor !== null && salePriceMinor !== undefined && salePriceMinor >= priceMinor) {
    throw new ValidationDomainError('salePriceMinor must be lower than priceMinor');
  }
}

function productData(dto: CreateProductDto, catalog: ProductCatalog) {
  return {
    retailerId: dto.retailerId,
    title: dto.title,
    description: dto.description ?? null,
    priceMinor: dto.priceMinor,
    salePriceMinor: dto.salePriceMinor ?? null,
    currency: catalog.currency,
    imageUrl: dto.imageUrl ?? null,
    url: dto.url ?? null,
    brand: dto.brand ?? null,
    availability: dto.availability ?? 'in stock',
    inventory: dto.inventory ?? null,
    isActive: dto.isActive ?? true,
  };
}
