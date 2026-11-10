import { createWriteStream, WriteStream } from 'node:fs';
import { once } from 'node:events';

// Writes one JSON object to disk field by field so arbitrarily long message histories never sit
// in memory at once. Honors stream backpressure on every write.
export class JsonArchiveWriter {
  private readonly stream: WriteStream;
  private fields = 0;

  constructor(path: string) {
    this.stream = createWriteStream(path, { encoding: 'utf8' });
  }

  async open(): Promise<void> {
    await this.write('{');
  }

  async field(name: string, value: unknown): Promise<void> {
    await this.write(`${this.separator()}${JSON.stringify(name)}:${JSON.stringify(value)}`);
  }

  async array(name: string, batches: AsyncIterable<unknown[]>): Promise<number> {
    await this.write(`${this.separator()}${JSON.stringify(name)}:[`);
    let count = 0;
    for await (const batch of batches) {
      if (batch.length === 0) {
        continue;
      }
      const chunk = batch.map((item) => JSON.stringify(item)).join(',');
      await this.write(count === 0 ? chunk : `,${chunk}`);
      count += batch.length;
    }
    await this.write(']');
    return count;
  }

  async close(): Promise<void> {
    this.stream.end('}');
    await once(this.stream, 'finish');
  }

  destroy(): void {
    this.stream.destroy();
  }

  private separator(): string {
    this.fields += 1;
    return this.fields === 1 ? '' : ',';
  }

  private async write(chunk: string): Promise<void> {
    if (!this.stream.write(chunk)) {
      await once(this.stream, 'drain');
    }
  }
}

// Generic id cursor pagination shared by every exported collection.
export async function* paginateById<T extends { id: string }>(
  fetch: (cursor: string | undefined, take: number) => Promise<T[]>,
  batchSize: number,
): AsyncGenerator<T[]> {
  let cursor: string | undefined;
  for (;;) {
    const rows = await fetch(cursor, batchSize);
    if (rows.length === 0) {
      return;
    }
    yield rows;
    if (rows.length < batchSize) {
      return;
    }
    cursor = rows[rows.length - 1].id;
  }
}
