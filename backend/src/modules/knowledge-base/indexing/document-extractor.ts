import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.errors';

export interface DocumentExtractor {
  supports(mimeType: string): boolean;
  extractText(buffer: Buffer, mimeType: string): Promise<string>;
}

export const DOCUMENT_EXTRACTOR = Symbol('DOCUMENT_EXTRACTOR');

export const PDF_MIME_TYPE = 'application/pdf';
export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
export const EXTRACTION_TIMEOUT_MS = 30_000;

export type ExtractionFailureReason =
  | 'too_large'
  | 'too_many_pages'
  | 'encrypted'
  | 'corrupt'
  | 'timeout'
  | 'empty'
  | 'ocr_unavailable';

export class ExtractorNotAvailableError extends DomainError {
  constructor(mimeType: string) {
    super(
      'EXTRACTOR_NOT_AVAILABLE',
      `No text extractor is registered for ${mimeType}.`,
      HttpStatus.NOT_IMPLEMENTED,
      { mimeType },
    );
  }
}

// One code for every extraction problem so clients key off a single value and read the reason
// from details; the message is safe to show on the source row.
export class ExtractionFailedError extends DomainError {
  constructor(
    readonly reason: ExtractionFailureReason,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super('EXTRACTION_FAILED', message, HttpStatus.UNPROCESSABLE_ENTITY, { reason, ...details });
  }
}
