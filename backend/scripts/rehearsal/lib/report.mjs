// Step bookkeeping and output. Each step prints exactly one line; a failure adds the response that
// caused it. Inside a chapter the first failure skips the remaining steps, because they build on
// each other, while later chapters still run so one bug does not hide the rest of the day.

const MAX_BODY_CHARS = 2000;

const results = [];
let chapterName = '';
let chapterNumber = 0;
let stepNumber = 0;
let chapterFailed = false;

export function chapter(number, name) {
  chapterNumber = number;
  chapterName = name;
  stepNumber = 0;
  chapterFailed = false;
  console.log(`\nChapter ${number}: ${name}`);
}

function format(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}

function describeFailure(error) {
  const lines = [`      reason: ${error?.message ?? String(error)}`];
  const response = error?.response;
  if (response) {
    const body = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
    lines.push(`      response: ${response.method} ${response.path} -> ${response.status}`);
    lines.push(`      body: ${(body ?? '').slice(0, MAX_BODY_CHARS)}`);
  }
  if (error?.last !== undefined) {
    lines.push(`      last observed: ${JSON.stringify(error.last)?.slice(0, MAX_BODY_CHARS)}`);
  }
  if (error?.lastError && !response) {
    lines.push(`      last error: ${error.lastError.message}`);
  }
  if (!response && error?.last === undefined && error?.stack && error?.constructor?.name !== 'HttpError') {
    lines.push(`      at: ${error.stack.split('\n').slice(1, 3).join(' | ').trim()}`);
  }
  return lines.join('\n');
}

export async function step(name, fn) {
  stepNumber += 1;
  const id = `${chapterNumber}.${stepNumber}`;
  const record = { id, chapter: chapterName, chapterNumber, name, status: 'SKIP', ms: 0 };
  results.push(record);
  if (chapterFailed) {
    console.log(`SKIP  ${id.padEnd(5)} ${name}`);
    return undefined;
  }
  const started = Date.now();
  try {
    const value = await fn();
    record.status = 'PASS';
    record.ms = Date.now() - started;
    console.log(`PASS  ${id.padEnd(5)} ${name} (${format(record.ms)})`);
    return value;
  } catch (error) {
    record.status = 'FAIL';
    record.ms = Date.now() - started;
    chapterFailed = true;
    console.log(`FAIL  ${id.padEnd(5)} ${name} (${format(record.ms)})`);
    console.log(describeFailure(error));
    return undefined;
  }
}

// Marks a chapter as failed when it could not even start, for example when an earlier chapter
// did not produce the state it needs.
export function abortChapter(reason) {
  stepNumber += 1;
  const id = `${chapterNumber}.${stepNumber}`;
  results.push({ id, chapter: chapterName, chapterNumber, name: reason, status: 'FAIL', ms: 0 });
  chapterFailed = true;
  console.log(`FAIL  ${id.padEnd(5)} ${reason}`);
}

export function summary(totalMs) {
  const byChapter = new Map();
  for (const r of results) {
    const entry = byChapter.get(r.chapterNumber) ?? { name: r.chapter, pass: 0, fail: 0, skip: 0, ms: 0 };
    entry[r.status.toLowerCase()] += 1;
    entry.ms += r.ms;
    byChapter.set(r.chapterNumber, entry);
  }
  console.log('\nSummary');
  console.log(`${'Chapter'.padEnd(40)} ${'Pass'.padStart(5)} ${'Fail'.padStart(5)} ${'Skip'.padStart(5)} ${'Time'.padStart(10)}`);
  for (const [number, e] of [...byChapter.entries()].sort((a, b) => a[0] - b[0])) {
    const label = `${number}. ${e.name}`.slice(0, 40);
    console.log(
      `${label.padEnd(40)} ${String(e.pass).padStart(5)} ${String(e.fail).padStart(5)} ${String(e.skip).padStart(5)} ${format(e.ms).padStart(10)}`,
    );
  }
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const skip = results.filter((r) => r.status === 'SKIP').length;
  console.log(`\nSteps: ${results.length}, passed ${pass}, failed ${fail}, skipped ${skip}. Total time ${format(totalMs)}.`);
  for (const r of results.filter((x) => x.status !== 'PASS')) {
    console.log(`  ${r.status} ${r.id} ${r.name}`);
  }
  return fail === 0 && skip === 0 && results.length > 0;
}
