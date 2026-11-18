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
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CatalogsService } from '../catalogs.service';
import {
  CreateCatalogDto,
  LinkMetaCatalogDto,
  ListCatalogsQueryDto,
  MetaSyncDto,
  UpdateCatalogDto,
} from '../dto/catalog.dto';

@ApiTags('catalogs')
@ApiBearerAuth()
@Controller('v1/catalogs')
export class CatalogsController {
  constructor(private readonly catalogs: CatalogsService) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListCatalogsQueryDto) {
    return this.catalogs.list(organizationId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Create a MANUAL catalog or a SHOPIFY catalog fed by an integration' })
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateCatalogDto) {
    return this.catalogs.create(organizationId, dto);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalogs.get(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCatalogDto,
  ) {
    return this.catalogs.update(organizationId, id, dto);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Delete a catalog',
    description:
      'MANUAL catalogs are deleted with their products. A linked SHOPIFY catalog is first unlinked and its products deactivated; deleting it again removes it.',
  })
  remove(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalogs.remove(organizationId, id);
  }

  @Put(':id/meta-link')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Link to a Meta catalog through a META_CLOUD channel' })
  linkMeta(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkMetaCatalogDto,
  ) {
    return this.catalogs.linkMeta(organizationId, id, dto);
  }

  @Delete(':id/meta-link')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  unlinkMeta(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.catalogs.unlinkMeta(organizationId, id);
  }

  @Post(':id/sync')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Queue a full Shopify import' })
  sync(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalogs.requestShopifySync(organizationId, id);
  }

  @Post(':id/meta-sync')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Queue a push of all products to the linked Meta catalog' })
  metaSync(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MetaSyncDto,
  ) {
    return this.catalogs.requestMetaSync(organizationId, id, dto);
  }
}
