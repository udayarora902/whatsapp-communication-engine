import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ContactsModule } from './contacts.module';
import { ContactImportProcessor } from './processors/contact-import.processor';

@Module({
  imports: [ContactsModule, BillingModule],
  providers: [ContactImportProcessor],
  exports: [ContactImportProcessor],
})
export class ContactsWorkerModule {}
