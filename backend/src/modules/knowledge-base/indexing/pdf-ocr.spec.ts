import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtractionFailedError, PDF_MIME_TYPE } from './document-extractor';
import { LibraryDocumentExtractor } from './library.document-extractor';
import { DEFAULT_OCR_OPTIONS, ExecFileFn, PdfOcr } from './pdf-ocr';

const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name));

interface Call {
  file: string;
  args: string[];
  timeout: number;
}

// Fake toolchain: pdftoppm writes the requested number of page images next to the output prefix
// and tesseract echoes which page it read.
function fakeExec(options: { pages?: number; missing?: string[]; fail?: string; hang?: string }) {
  const calls: Call[] = [];
  const exec: ExecFileFn = async (file, args, opts) => {
    calls.push({ file, args, timeout: opts.timeout });
    if (options.missing?.includes(file)) {
      throw Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' });
    }
    const probe = args.includes('-v') || args.includes('--version');
    if (options.hang === file && !probe) {
      throw Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' });
    }
    if (options.fail === file && !probe) {
      throw Object.assign(new Error('exit 1'), { code: 1 });
    }
    if (file === 'pdftoppm' && !probe) {
      const prefix = args[args.length - 1];
      for (let i = 1; i <= (options.pages ?? 2); i += 1) {
        writeFileSync(`${prefix}-${String(i).padStart(2, '0')}.png`, 'png');
      }
    }
    const page = /page-(\d+)\.png$/.exec(args[0] ?? '')?.[1];
    return {
      stdout: file === 'tesseract' && page ? `Text of page ${Number(page)}\n` : '',
      stderr: '',
    };
  };
  return { exec, calls };
}

async function reasonOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'OK';
  } catch (error) {
    return error instanceof ExtractionFailedError ? error.reason : String(error);
  }
}

describe('PdfOcr', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'qr-ocr-spec-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const make = (fake: ReturnType<typeof fakeExec>, overrides = {}) =>
    new PdfOcr({ ...DEFAULT_OCR_OPTIONS, enabled: true, ...overrides }, fake.exec, root);

  it('rasterizes with pdftoppm, reads pages in order with tesseract and cleans up', async () => {
    const fake = fakeExec({ pages: 3 });
    const ocr = make(fake, { maxPages: 5 });
    expect(await ocr.detect()).toBe(true);
    const text = await ocr.recognize(Buffer.from('%PDF-1.4'));
    expect(text).toBe('Text of page 1\n\n\nText of page 2\n\n\nText of page 3\n');
    const [, , raster, ...pages] = fake.calls;
    expect(raster.file).toBe('pdftoppm');
    expect(raster.args.slice(0, 8)).toEqual(['-r', '200', '-gray', '-png', '-f', '1', '-l', '5']);
    expect(raster.args[8]).toMatch(/qr-ocr-[^/]+\/input\.pdf$/);
    expect(pages.map((c) => [c.file, c.args.slice(1)])).toEqual(
      [1, 2, 3].map(() => ['tesseract', ['stdout', '-l', 'eng', '--psm', '3']]),
    );
    expect(pages.every((c) => c.timeout > 0 && c.timeout <= DEFAULT_OCR_OPTIONS.timeoutMs)).toBe(
      true,
    );
    expect(readdirSync(root)).toEqual([]);
  });

  it('caps the number of pages it reads', async () => {
    const fake = fakeExec({ pages: 4 });
    const ocr = make(fake, { maxPages: 2 });
    await ocr.detect();
    await ocr.recognize(Buffer.from('%PDF'));
    expect(
      fake.calls.filter((c) => c.file === 'tesseract' && !c.args.includes('--version')),
    ).toHaveLength(2);
  });

  it('reports ocr_unavailable when a binary is missing or OCR is off', async () => {
    const missing = make(fakeExec({ missing: ['tesseract'] }));
    expect(await missing.detect()).toBe(false);
    expect(await reasonOf(missing.recognize(Buffer.from('%PDF')))).toBe('ocr_unavailable');
    const off = new PdfOcr(DEFAULT_OCR_OPTIONS, fakeExec({}).exec, root);
    expect(await off.detect()).toBe(false);
  });

  it('maps timeouts and tool failures and still removes the temp directory', async () => {
    const hang = make(fakeExec({ hang: 'tesseract' }));
    await hang.detect();
    expect(await reasonOf(hang.recognize(Buffer.from('%PDF')))).toBe('timeout');
    const broken = make(fakeExec({ fail: 'pdftoppm' }));
    await broken.detect();
    expect(await reasonOf(broken.recognize(Buffer.from('%PDF')))).toBe('corrupt');
    expect(readdirSync(root)).toEqual([]);
  });
});

describe('LibraryDocumentExtractor with OCR', () => {
  const blank = fixture('blank.pdf');

  it('keeps reporting empty PDFs when OCR is off', async () => {
    expect(await reasonOf(new LibraryDocumentExtractor().extractText(blank, PDF_MIME_TYPE))).toBe(
      'empty',
    );
  });

  it('falls back to OCR for a PDF without a text layer', async () => {
    const fake = fakeExec({ pages: 1 });
    const ocr = new PdfOcr({ ...DEFAULT_OCR_OPTIONS, enabled: true }, fake.exec);
    await ocr.detect();
    const extractor = new LibraryDocumentExtractor(undefined, ocr);
    await expect(extractor.extractText(blank, PDF_MIME_TYPE)).resolves.toBe('Text of page 1');
  });

  it('fails with ocr_unavailable when OCR is on but the binaries are missing', async () => {
    const ocr = new PdfOcr(
      { ...DEFAULT_OCR_OPTIONS, enabled: true },
      fakeExec({ missing: ['pdftoppm', 'tesseract'] }).exec,
    );
    await ocr.detect();
    const extractor = new LibraryDocumentExtractor(undefined, ocr);
    expect(await reasonOf(extractor.extractText(blank, PDF_MIME_TYPE))).toBe('ocr_unavailable');
  });
});

const hasBinary = (file: string, flag: string) => {
  try {
    execFileSync(file, [flag], { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
};
const toolchain = hasBinary('pdftoppm', '-v') && hasBinary('tesseract', '--version');

// Runs only where poppler and tesseract are installed; skipped elsewhere.
(toolchain ? describe : describe.skip)('PdfOcr with the real toolchain', () => {
  it('reads the text of a rendered PDF page', async () => {
    const root = mkdtempSync(join(tmpdir(), 'qr-ocr-real-'));
    try {
      const ocr = new PdfOcr({ ...DEFAULT_OCR_OPTIONS, enabled: true }, undefined, root);
      expect(await ocr.detect()).toBe(true);
      const text = await ocr.recognize(fixture('sample.pdf'));
      expect(text.toLowerCase()).toContain('warranty');
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
