import { Worker } from 'node:worker_threads';
import { ExtractionFailedError } from './document-extractor';

export type ExtractionKind = 'pdf' | 'docx';

export interface WorkerLimits {
  maxPdfPages: number;
  timeoutMs: number;
  maxHeapMb: number;
}

export type WorkerResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'too_many_pages'; pages: number }
  | { ok: false; errorName: string };

// The parser runs in its own thread so a hostile or huge document cannot block the event loop,
// the timeout can actually stop the work (terminate), and memory is capped per document. The
// script is plain CommonJS evaluated by Node directly, which also keeps pdf.js's dynamic worker
// import outside any test runner sandbox. Module paths are resolved by the caller so the thread
// does not depend on the process working directory.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const { kind, modulePath, data, maxPdfPages } = workerData;
async function run() {
  if (kind === 'pdf') {
    const { PDFParse } = require(modulePath);
    const parser = new PDFParse({ data, verbosity: 0 });
    try {
      const info = await parser.getInfo();
      if (info.total > maxPdfPages) {
        return { ok: false, reason: 'too_many_pages', pages: info.total };
      }
      const result = await parser.getText({ pageJoiner: '' });
      return { ok: true, text: result.text };
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
  const mammoth = require(modulePath);
  const result = await mammoth.extractRawText({ buffer: Buffer.from(data) });
  return { ok: true, text: result.value };
}
run().then(
  (result) => parentPort.postMessage(result),
  (error) => parentPort.postMessage({ ok: false, errorName: (error && error.name) || 'Error' }),
);
`;

const MODULES: Record<ExtractionKind, string> = { pdf: 'pdf-parse', docx: 'mammoth' };

export function runExtractionWorker(
  kind: ExtractionKind,
  buffer: Buffer,
  limits: WorkerLimits,
): Promise<WorkerResult> {
  return new Promise<WorkerResult>((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        kind,
        modulePath: require.resolve(MODULES[kind]),
        data: new Uint8Array(buffer),
        maxPdfPages: limits.maxPdfPages,
      },
      resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb },
      stdout: true,
      stderr: true,
    });
    // Output is piped and discarded so parser warnings never reach the service logs.
    worker.stdout.resume();
    worker.stderr.resume();
    let settled = false;
    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        fn();
        void worker.terminate();
      }
    };
    const timer = setTimeout(
      () =>
        settle(() =>
          reject(
            new ExtractionFailedError(
              'timeout',
              `Document extraction timed out after ${limits.timeoutMs}ms`,
              { timeoutMs: limits.timeoutMs },
            ),
          ),
        ),
      limits.timeoutMs,
    );
    worker.once('message', (result: WorkerResult) => settle(() => resolve(result)));
    worker.once('error', (error: Error) =>
      settle(() => resolve({ ok: false, errorName: error.name || 'WorkerError' })),
    );
    worker.once('exit', (code) =>
      settle(() => resolve({ ok: false, errorName: `WorkerExit${code}` })),
    );
  });
}
