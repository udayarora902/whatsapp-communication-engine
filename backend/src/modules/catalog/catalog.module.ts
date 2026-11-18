import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CatalogJobsService } from './catalog-jobs.service';
import { CatalogService } from './catalog.service';
import { CatalogsService } from './catalogs.service';
import { CatalogsController } from './controllers/catalogs.controller';
import { ProductsController } from './controllers/products.controller';
import { ShopifyProductListener } from './listeners/shopify-product.listener';
import { MetaCatalogSyncService } from './meta-catalog-sync.service';
import { MetaCatalogApi } from './meta/meta-catalog.api';
import { ProductsService } from './products.service';
import { ShopifyCatalogSyncService } from './shopify-catalog-sync.service';
import { ShopifyProductsClient } from './shopify/shopify-products.client';

// The listener lives here rather than in the worker module because Shopify product events may be
// emitted from either process; it only enqueues jobs.
@Module({
  imports: [ChannelsModule, IntegrationsModule],
  controllers: [CatalogsController, ProductsController],
  providers: [
    CatalogService,
    CatalogsService,
    ProductsService,
    CatalogJobsService,
    MetaCatalogApi,
    ShopifyProductsClient,
    ShopifyCatalogSyncService,
    MetaCatalogSyncService,
    ShopifyProductListener,
  ],
  exports: [CatalogService, CatalogJobsService, ShopifyCatalogSyncService, MetaCatalogSyncService],
})
export class CatalogModule {}
