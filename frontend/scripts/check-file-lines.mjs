import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const LIMIT = Number(process.env.MAX_FILE_LINES ?? 300);
const ROOTS = ['src', 'e2e'];
const ALLOWLIST = new Set((process.env.LINE_LIMIT_ALLOWLIST ?? '').split(',').filter(Boolean));

function walk(dir, out) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      if (entry === 'node_modules' || entry === 'migrations') continue;
      walk(full, out);
    } else if (/\.(ts|tsx|mjs|css)$/.test(entry) && !entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
}

const files = [];
for (const root of ROOTS) {
  try {
    walk(root, files);
  } catch {
    // root may not exist yet
  }
}

const offenders = [];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n').length;
  if (lines > LIMIT && !ALLOWLIST.has(relative(process.cwd(), file))) {
    offenders.push({ file, lines });
  }
}

if (offenders.length > 0) {
  console.error(`Files exceeding ${LIMIT} lines:`);
  for (const o of offenders.sort((a, b) => b.lines - a.lines)) {
    console.error(`  ${o.lines}\t${o.file}`);
  }
  process.exit(1);
}
console.log(`All ${files.length} files are within ${LIMIT} lines`);
