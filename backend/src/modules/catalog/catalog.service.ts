import { Injectable } from '@nestjs/common';
import { CatalogForMessaging, CatalogLookupPort } from './catalog.contracts';

// Stub with the stable public signature. The catalog work stream replaces the implementation.
@Injectable()
export class CatalogService implements CatalogLookupPort {
  async getForMessaging(
    _organizationId: string,
    _catalogId: string,
    _retailerIds: string[],
  ): Promise<CatalogForMessaging> {
    throw new Error('CatalogService.getForMessaging is not implemented yet');
  }
}
