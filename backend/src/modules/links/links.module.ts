import { Module } from '@nestjs/common';
import { LinkRedirectController } from './controllers/link-redirect.controller';
import { LinksController } from './controllers/links.controller';
import { LinksService } from './links.service';
import { LinkConversionListener } from './listeners/link-conversion.listener';
import { LinkAttributionService } from './services/link-attribution.service';
import { LinkClickRecorderService } from './services/link-click-recorder.service';
import { LinkRedirectService } from './services/link-redirect.service';
import { LinksQueryService } from './services/links-query.service';

@Module({
  controllers: [LinksController, LinkRedirectController],
  providers: [
    LinksService,
    LinksQueryService,
    LinkRedirectService,
    LinkClickRecorderService,
    LinkAttributionService,
    LinkConversionListener,
  ],
  exports: [LinksService, LinkClickRecorderService, LinkAttributionService],
})
export class LinksModule {}
