import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

export class ProductsNotFoundError extends DomainError {
  constructor(missingRetailerIds: string[]) {
    super(
      'PRODUCTS_NOT_FOUND',
      `${missingRetailerIds.length} product(s) are missing or inactive in this catalog`,
      HttpStatus.UNPROCESSABLE_ENTITY,
      { missingRetailerIds },
    );
  }
}

export class CatalogReadOnlyError extends DomainError {
  constructor(message = 'Products of a synced catalog can only be activated or deactivated') {
    super('CATALOG_READ_ONLY', message, HttpStatus.CONFLICT);
  }
}

// Sync failures are split by whether retrying the job can help. Terminal ones (bad token, missing
// link) become UnrecoverableError in the processor so the job goes straight to the failed set.
export class CatalogSyncTerminalError extends Error {
  constructor(
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CatalogSyncTerminalError';
  }
}

export class CatalogSyncRetryableError extends Error {
  constructor(
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CatalogSyncRetryableError';
  }
}
