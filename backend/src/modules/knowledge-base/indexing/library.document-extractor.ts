import {
  DOCX_MIME_TYPE,
  DocumentExtractor,
  EXTRACTION_TIMEOUT_MS,
  ExtractionFailedError,
  ExtractorNotAvailableError,
  MAX_DOCUMENT_BYTES,
  MAX_PDF_PAGES,
  PDF_MIME_TYPE,
} from './document-extractor';
import { WorkerLimits, WorkerResult, runExtractionWorker } from './extraction-worker';
import { PdfOcr } from './pdf-ocr';

export interface ExtractorLimits extends WorkerLimits {
  maxBytes: number;
}

export const DEFAULT_EXTRACTOR_LIMITS: ExtractorLimits = {
  maxBytes: MAX_DOCUMENT_BYTES,
  maxPdfPages: MAX_PDF_PAGES,
  timeoutMs: EXTRACTION_TIMEOUT_MS,
  maxHeapMb: 512,
};

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
// Password protected Office files are wrapped in an OLE compound file instead of a zip.
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

// pdf.js reports problems through named exception classes, and only the name crosses the
// thread boundary.
export function classifyWorkerFailure(
  label: 'PDF' | 'DOCX',
  result: Exclude<WorkerResult, { ok: true }>,
  maxPdfPages: number,
): ExtractionFailedError {
  if ('reason' in result) {
    return new ExtractionFailedError('too_many_pages', `PDFs are limited to ${maxPdfPages} pages`, {
      pages: result.pages,
      maxPages: maxPdfPages,
    });
  }
  if (result.errorName === 'PasswordException') {
    return new ExtractionFailedError(
      'encrypted',
      'The PDF is password protected. Remove the password and upload it again.',
    );
  }
  if (result.errorName === 'ERR_WORKER_OUT_OF_MEMORY') {
    return new ExtractionFailedError('too_large', `The ${label} needs too much memory to parse.`);
  }
  return new ExtractionFailedError(
    'corrupt',
    `The ${label} could not be read; it may be damaged.`,
    { parserError: result.errorName },
  );
}

// Text normalisation shared by both formats: unify line endings, drop trailing spaces and
// collapse runs of blank lines so the chunker sees clean paragraphs.
export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Registered through a factory in the module because the limits argument is not injectable.
export class LibraryDocumentExtractor implements DocumentExtractor {
  constructor(
    private readonly limits: ExtractorLimits = DEFAULT_EXTRACTOR_LIMITS,
    private readonly ocr: PdfOcr | null = null,
  ) {}

  supports(mimeType: string): boolean {
    return mimeType === PDF_MIME_TYPE || mimeType === DOCX_MIME_TYPE;
  }

  async extractText(buffer: Buffer, mimeType: string): Promise<string> {
    if (!this.supports(mimeType)) {
      throw new ExtractorNotAvailableError(mimeType);
    }
    if (buffer.length > this.limits.maxBytes) {
      throw new ExtractionFailedError('too_large', 'Documents are limited to 10 MB', {
        bytes: buffer.length,
        maxBytes: this.limits.maxBytes,
      });
    }
    const isPdf = mimeType === PDF_MIME_TYPE;
    const label = isPdf ? 'PDF' : 'DOCX';
    if (isPdf) {
      this.assertPdfHeader(buffer);
    } else {
      this.assertDocxContainer(buffer);
    }
    const result = await runExtractionWorker(isPdf ? 'pdf' : 'docx', buffer, this.limits);
    if (!result.ok) {
      throw classifyWorkerFailure(label, result, this.limits.maxPdfPages);
    }
    const text = normalizeExtractedText(result.text);
    // A PDF without a text layer is usually a scan. OCR runs only when it is switched on, and an
    // enabled but missing toolchain is reported as such so operators know what to install.
    if (text.length === 0 && isPdf && this.ocr?.enabled) {
      const recognized = normalizeExtractedText(await this.ocr.recognize(buffer));
      if (recognized.length > 0) {
        return recognized;
      }
    }
    if (text.length === 0) {
      throw new ExtractionFailedError(
        'empty',
        `The ${label} contains no extractable text. Scanned documents need OCR first.`,
      );
    }
    return text;
  }

  private assertPdfHeader(buffer: Buffer): void {
    if (!buffer.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
      throw new ExtractionFailedError('corrupt', 'The file is not a PDF document.');
    }
  }

  private assertDocxContainer(buffer: Buffer): void {
    const magic = buffer.subarray(0, 4);
    if (magic.equals(OLE_MAGIC)) {
      throw new ExtractionFailedError(
        'encrypted',
        'The document is password protected or in the legacy .doc format. Save it as an unprotected DOCX.',
      );
    }
    if (!magic.equals(ZIP_MAGIC)) {
      throw new ExtractionFailedError('corrupt', 'The file is not a DOCX document.');
    }
  }
}
