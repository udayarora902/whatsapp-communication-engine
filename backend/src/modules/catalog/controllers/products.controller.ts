import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import {
  BulkUpsertProductsDto,
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from '../dto/product.dto';
import { ProductsService } from '../products.service';

@ApiTags('catalogs')
@ApiBearerAuth()
@Controller('v1/catalogs/:catalogId/products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  list(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Query() query: ListProductsQueryDto,
  ) {
    return this.products.list(organizationId, catalogId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Body() dto: CreateProductDto,
  ) {
    return this.products.create(organizationId, catalogId, dto);
  }

  @Post('bulk')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Upsert up to 1000 products of a MANUAL catalog by retailerId' })
  bulk(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Body() dto: BulkUpsertProductsDto,
  ) {
    return this.products.bulkUpsert(organizationId, catalogId, dto);
  }

  @Get(':productId')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  get(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
  ) {
    return this.products.get(organizationId, catalogId, productId);
  }

  @Patch(':productId')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Update a product; synced catalogs only accept isActive' })
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.products.update(organizationId, catalogId, productId, dto);
  }

  @Delete(':productId')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<void> {
    await this.products.remove(organizationId, catalogId, productId);
  }
}
