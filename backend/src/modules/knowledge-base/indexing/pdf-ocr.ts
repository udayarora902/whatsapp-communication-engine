import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Logger } from '@nestjs/common';
import { ExtractionFailedError } from './document-extractor';

export interface ExecOptions {
  timeout: number;
  maxBuffer: number;
  windowsHide: boolean;
}

export type ExecFileFn = (
  file: string,
  args: string[],
  options: ExecOptions,
) => Promise<{ stdout: string; stderr: string }>;

export interface OcrOptions {
  enabled: boolean;
  maxPages: number;
  timeoutMs: number;
  dpi: number;
  language: string;
}

export const DEFAULT_OCR_OPTIONS: OcrOptions = {
  enabled: false,
  maxPages: 20,
  timeoutMs: 120_000,
  dpi: 200,
  language: 'eng',
};

const OUTPUT_LIMIT_BYTES = 8 * 1024 * 1024;
const PAGE_IMAGE = /^page-(\d+)\.png$/;

// OCR for scanned PDFs through system binaries: pdftoppm (poppler) rasterizes pages and tesseract
// reads them. execFile never starts a shell, every argument is fixed or generated here, each call
// shares one overall deadline, pages are capped, and the temp directory is always removed.
export class PdfOcr {
  private readonly logger = new Logger(PdfOcr.name);
  private availability: boolean | null = null;

  constructor(
    readonly options: OcrOptions = DEFAULT_OCR_OPTIONS,
    private readonly exec: ExecFileFn = promisify(execFile) as unknown as ExecFileFn,
    private readonly tempRoot: string = tmpdir(),
  ) {}

  get enabled(): boolean {
    return this.options.enabled;
  }

  // Probed once at startup; a binary installed later needs a restart, which keeps hot paths free
  // of process spawning just to check.
  async detect(): Promise<boolean> {
    if (!this.options.enabled) {
      this.availability = false;
      return false;
    }
    const probe = (file: string, args: string[]) =>
      this.exec(file, args, { timeout: 5_000, maxBuffer: 64 * 1024, windowsHide: true }).then(
        () => true,
        () => false,
      );
    const [pdftoppm, tesseract] = await Promise.all([
      probe('pdftoppm', ['-v']),
      probe('tesseract', ['--version']),
    ]);
    this.availability = pdftoppm && tesseract;
    if (this.availability) {
      this.logger.log('OCR enabled: pdftoppm and tesseract found on PATH');
    } else {
      const missing = [!pdftoppm && 'pdftoppm', !tesseract && 'tesseract'].filter(Boolean);
      this.logger.warn(`OCR enabled but unavailable; missing on PATH: ${missing.join(', ')}`);
    }
    return this.availability;
  }

  get available(): boolean {
    return this.availability === true;
  }

  async recognize(pdf: Buffer): Promise<string> {
    if (!this.available) {
      throw new ExtractionFailedError(
        'ocr_unavailable',
        'The PDF has no text layer and OCR is not available on this server.',
      );
    }
    const deadline = Date.now() + this.options.timeoutMs;
    const dir = await mkdtemp(join(this.tempRoot, 'qr-ocr-'));
    try {
      const input = join(dir, 'input.pdf');
      await writeFile(input, pdf);
      await this.run(deadline, 'pdftoppm', [
        '-r',
        String(this.options.dpi),
        '-gray',
        '-png',
        '-f',
        '1',
        '-l',
        String(this.options.maxPages),
        input,
        join(dir, 'page'),
      ]);
      const pages = (await readdir(dir))
        .map((name) => ({ name, n: Number(PAGE_IMAGE.exec(name)?.[1] ?? NaN) }))
        .filter((p) => Number.isInteger(p.n))
        .sort((a, b) => a.n - b.n)
        .slice(0, this.options.maxPages);
      const texts: string[] = [];
      // Pages run one at a time so a large scan cannot start many CPU heavy processes at once.
      for (const page of pages) {
        const { stdout } = await this.run(deadline, 'tesseract', [
          join(dir, page.name),
          'stdout',
          '-l',
          this.options.language,
          '--psm',
          '3',
        ]);
        texts.push(stdout);
      }
      return texts.join('\n\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async run(deadline: number, file: string, args: string[]) {
    const timeout = deadline - Date.now();
    if (timeout <= 0) {
      throw timedOut(this.options.timeoutMs);
    }
    try {
      return await this.exec(file, args, {
        timeout,
        maxBuffer: OUTPUT_LIMIT_BYTES,
        windowsHide: true,
      });
    } catch (error) {
      const failure = error as { killed?: boolean; signal?: string | null; code?: unknown };
      if (failure.killed || failure.signal === 'SIGTERM') {
        throw timedOut(this.options.timeoutMs);
      }
      // Exit details stay in the log; the stored reason is generic and safe to show.
      this.logger.warn(`${file} failed during OCR: code ${String(failure.code ?? 'unknown')}`);
      throw new ExtractionFailedError('corrupt', 'The scanned PDF could not be read by OCR.', {
        tool: file,
      });
    }
  }
}

function timedOut(timeoutMs: number): ExtractionFailedError {
  return new ExtractionFailedError('timeout', 'OCR of the scanned PDF took too long.', {
    timeoutMs,
  });
}
