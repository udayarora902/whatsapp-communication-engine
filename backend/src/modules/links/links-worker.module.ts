import { Module } from '@nestjs/common';
import { LinksModule } from './links.module';
import { LinkClickProcessor } from './processors/link-click.processor';

@Module({
  imports: [LinksModule],
  providers: [LinkClickProcessor],
})
export class LinksWorkerModule {}
