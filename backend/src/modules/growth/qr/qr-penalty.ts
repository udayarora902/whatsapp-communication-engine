const RUN_PENALTY = 3;
const BLOCK_PENALTY = 3;
const FINDER_LIKE_PENALTY = 40;
const BALANCE_PENALTY = 10;
const FINDER_LIKE_PATTERNS = ['10111010000', '00001011101'];

function linePenalty(line: readonly boolean[]): number {
  let penalty = 0;
  let runLength = 1;
  for (let i = 1; i <= line.length; i += 1) {
    if (i < line.length && line[i] === line[i - 1]) {
      runLength += 1;
      continue;
    }
    if (runLength >= 5) {
      penalty += RUN_PENALTY + (runLength - 5);
    }
    runLength = 1;
  }
  const text = line.map((dark) => (dark ? '1' : '0')).join('');
  for (const pattern of FINDER_LIKE_PATTERNS) {
    let from = text.indexOf(pattern);
    while (from !== -1) {
      penalty += FINDER_LIKE_PENALTY;
      from = text.indexOf(pattern, from + 1);
    }
  }
  return penalty;
}

// Scores a masked symbol with the four ISO/IEC 18004 penalty rules; the lowest score wins.
export function maskPenalty(modules: readonly boolean[][]): number {
  const size = modules.length;
  let penalty = 0;
  let dark = 0;
  for (let y = 0; y < size; y += 1) {
    penalty += linePenalty(modules[y]);
    penalty += linePenalty(modules.map((row) => row[y]));
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) {
        dark += 1;
      }
      if (x < size - 1 && y < size - 1) {
        const color = modules[y][x];
        if (
          modules[y][x + 1] === color &&
          modules[y + 1][x] === color &&
          modules[y + 1][x + 1] === color
        ) {
          penalty += BLOCK_PENALTY;
        }
      }
    }
  }
  const percent = (dark * 100) / (size * size);
  const lowerFive = Math.floor(percent / 5) * 5;
  const deviation = Math.min(Math.abs(lowerFive - 50), Math.abs(lowerFive + 5 - 50)) / 5;
  return penalty + deviation * BALANCE_PENALTY;
}
