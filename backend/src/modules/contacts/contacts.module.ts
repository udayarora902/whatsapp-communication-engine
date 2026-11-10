import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../infra/queue/queue-names';
import { BillingModule } from '../billing/billing.module';
import { ConsentService } from './consent.service';
import { ContactAttributesService } from './contact-attributes.service';
import { ContactBulkService } from './contact-bulk.service';
import { ContactImportsService } from './contact-imports.service';
import { ContactMergeService } from './contact-merge.service';
import { ContactTimelineService } from './contact-timeline.service';
import { ContactsExportService } from './contacts-export.service';
import { ContactsQueryService } from './contacts-query.service';
import { ContactsService } from './contacts.service';
import { AttributeDefinitionsController } from './controllers/attribute-definitions.controller';
import { ContactConsentController } from './controllers/contact-consent.controller';
import { ContactImportsController } from './controllers/contact-imports.controller';
import { ContactsController } from './controllers/contacts.controller';
import { NotesController } from './controllers/notes.controller';
import { ContactTagsController, TagsController } from './controllers/tags.controller';
import { ImportBatchWriter } from './import/import-batch-writer';
import { InboundMessageListener } from './listeners/inbound-message.listener';
import { NotesService } from './notes.service';
import { SuppressionService } from './suppression.service';
import { TagsService } from './tags.service';

// Controller order matters: literal sub-paths (imports, export, suppressions) must be registered
// before the /contacts/:id routes.
@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.CONTACT_IMPORT }), BillingModule],
  controllers: [
    ContactImportsController,
    ContactConsentController,
    ContactsController,
    ContactTagsController,
    TagsController,
    NotesController,
    AttributeDefinitionsController,
  ],
  providers: [
    ContactsService,
    ContactsQueryService,
    ContactAttributesService,
    ContactBulkService,
    ContactMergeService,
    ContactTimelineService,
    ContactsExportService,
    ContactImportsService,
    ImportBatchWriter,
    ConsentService,
    SuppressionService,
    TagsService,
    NotesService,
    InboundMessageListener,
  ],
  exports: [
    ContactsService,
    TagsService,
    ContactsQueryService,
    ContactAttributesService,
    SuppressionService,
    ConsentService,
    ImportBatchWriter,
  ],
})
export class ContactsModule {}
