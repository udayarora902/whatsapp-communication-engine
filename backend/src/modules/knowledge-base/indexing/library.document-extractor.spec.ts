import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DOCX_MIME_TYPE,
  ExtractionFailedError,
  ExtractorNotAvailableError,
  PDF_MIME_TYPE,
} from './document-extractor';
import {
  DEFAULT_EXTRACTOR_LIMITS,
  LibraryDocumentExtractor,
  normalizeExtractedText,
} from './library.document-extractor';

// Fixtures are produced by __fixtures__/generate-fixtures.mjs and committed.
const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name));

async function failureOf(work: Promise<unknown>): Promise<ExtractionFailedError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ExtractionFailedError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected extraction to fail');
}

describe('LibraryDocumentExtractor', () => {
  const extractor = new LibraryDocumentExtractor();

  it('extracts the text of a one page PDF', async () => {
    const text = await extractor.extractText(fixture('sample.pdf'), PDF_MIME_TYPE);
    expect(text).toBe('Warranty policy. Every Acme kettle carries a two year warranty.');
  });

  it('extracts the text of a DOCX', async () => {
    const text = await extractor.extractText(fixture('sample.docx'), DOCX_MIME_TYPE);
    expect(text).toBe('Shipping guide. Orders above fifty dollars ship free within three days.');
  });

  it('reports encrypted PDFs', async () => {
    const error = await failureOf(extractor.extractText(fixture('encrypted.pdf'), PDF_MIME_TYPE));
    expect(error.code).toBe('EXTRACTION_FAILED');
    expect(error.reason).toBe('encrypted');
    expect(error.message).toContain('password');
  });

  it('reports corrupt PDFs and files that are not PDFs at all', async () => {
    const corrupt = await failureOf(extractor.extractText(fixture('corrupt.pdf'), PDF_MIME_TYPE));
    expect(corrupt.reason).toBe('corrupt');
    const notPdf = await failureOf(extractor.extractText(Buffer.from('hello'), PDF_MIME_TYPE));
    expect(notPdf.reason).toBe('corrupt');
  });

  it('reports corrupt and password protected DOCX files', async () => {
    const corrupt = await failureOf(
      extractor.extractText(Buffer.from('PK\u0003\u0004broken zip'), DOCX_MIME_TYPE),
    );
    expect(corrupt.reason).toBe('corrupt');
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(64)]);
    const protectedDoc = await failureOf(extractor.extractText(ole, DOCX_MIME_TYPE));
    expect(protectedDoc.reason).toBe('encrypted');
  });

  it('enforces the size cap before parsing', async () => {
    const small = new LibraryDocumentExtractor({ ...DEFAULT_EXTRACTOR_LIMITS, maxBytes: 100 });
    const error = await failureOf(small.extractText(fixture('sample.pdf'), PDF_MIME_TYPE));
    expect(error.reason).toBe('too_large');
    expect(DEFAULT_EXTRACTOR_LIMITS.maxBytes).toBe(10 * 1024 * 1024);
  });

  it('enforces the page cap', async () => {
    const strict = new LibraryDocumentExtractor({ ...DEFAULT_EXTRACTOR_LIMITS, maxPdfPages: 0 });
    const error = await failureOf(strict.extractText(fixture('sample.pdf'), PDF_MIME_TYPE));
    expect(error.reason).toBe('too_many_pages');
    expect(error.details).toMatchObject({ pages: 1, maxPages: 0 });
    expect(DEFAULT_EXTRACTOR_LIMITS.maxPdfPages).toBe(500);
  });

  it('rejects unsupported mime types', async () => {
    expect(extractor.supports('text/plain')).toBe(false);
    await expect(extractor.extractText(Buffer.from('x'), 'text/plain')).rejects.toBeInstanceOf(
      ExtractorNotAvailableError,
    );
  });

  it('terminates extractions that exceed the timeout', async () => {
    const hasty = new LibraryDocumentExtractor({ ...DEFAULT_EXTRACTOR_LIMITS, timeoutMs: 1 });
    const error = await failureOf(hasty.extractText(fixture('sample.pdf'), PDF_MIME_TYPE));
    expect(error.reason).toBe('timeout');
    expect(DEFAULT_EXTRACTOR_LIMITS.timeoutMs).toBe(30_000);
  });

  it('normalises whitespace', () => {
    expect(normalizeExtractedText('a  \r\nb\n\n\n\nc  ')).toBe('a\nb\n\nc');
  });
});
