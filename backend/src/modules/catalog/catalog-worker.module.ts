import { Module } from '@nestjs/common';
import { CatalogSyncCron } from './catalog-sync.cron';
import { CatalogModule } from './catalog.module';
import { CatalogSyncProcessor } from './processors/catalog-sync.processor';

@Module({
  imports: [CatalogModule],
  providers: [CatalogSyncProcessor, CatalogSyncCron],
  exports: [CatalogSyncProcessor, CatalogSyncCron],
})
export class CatalogWorkerModule {}
