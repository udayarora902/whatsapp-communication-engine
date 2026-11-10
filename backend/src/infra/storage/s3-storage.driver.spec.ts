import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { LocalStorageDriver } from './local-storage.driver';
import { isNotFound, S3ClientLike, S3StorageDriver } from './s3-storage.driver';
import { storageDriverFactory } from './storage.module';

interface SentCommand {
  name: string;
  input: Record<string, unknown>;
}

class FakeS3Client implements S3ClientLike {
  readonly sent: SentCommand[] = [];
  readonly objects = new Map<string, Buffer>();

  async send(command: unknown): Promise<unknown> {
    const cmd = command as { constructor: { name: string }; input: Record<string, unknown> };
    const name = cmd.constructor.name;
    const key = String(cmd.input.Key);
    this.sent.push({ name, input: cmd.input });
    if (name === 'PutObjectCommand') {
      const body = cmd.input.Body;
      this.objects.set(key, Buffer.isBuffer(body) ? body : Buffer.from('stream'));
      return {};
    }
    if (name === 'GetObjectCommand') {
      const stored = this.objects.get(key);
      return { Body: { transformToByteArray: async () => new Uint8Array(stored ?? []) } };
    }
    if (name === 'HeadObjectCommand') {
      if (!this.objects.has(key)) {
        throw Object.assign(new Error('not found'), { name: 'NotFound' });
      }
      return {};
    }
    if (name === 'DeleteObjectCommand') {
      this.objects.delete(key);
      return {};
    }
    throw new Error(`Unexpected command ${name}`);
  }
}

describe('S3StorageDriver', () => {
  let client: FakeS3Client;
  let driver: S3StorageDriver;

  beforeEach(() => {
    client = new FakeS3Client();
    driver = new S3StorageDriver(client, {
      bucket: 'qr-bucket',
      presign: async (_c, command, expires) =>
        `https://signed.example/${String(command.input.Key)}?e=${expires}`,
    });
  });

  it('puts objects with content type and AES256 server side encryption', async () => {
    const stored = await driver.put('org-1/media/a.png', Buffer.from('abc'), 'image/png');
    expect(stored).toEqual({ key: 'org-1/media/a.png', size: 3, contentType: 'image/png' });
    expect(client.sent[0]).toMatchObject({
      name: 'PutObjectCommand',
      input: {
        Bucket: 'qr-bucket',
        Key: 'org-1/media/a.png',
        ContentType: 'image/png',
        ServerSideEncryption: 'AES256',
      },
    });
  });

  it('streams files with an explicit content length', async () => {
    const dir = await mkdtemp(join(tmpdir(), 's3-driver-'));
    const file = join(dir, 'archive.json');
    await writeFile(file, '{"hello":"world"}');
    try {
      const stored = await driver.putFile('org-1/privacy/x.json', file, 'application/json');
      expect(stored.size).toBe(17);
      expect(client.sent[0].input.ContentLength).toBe(17);
      expect(client.sent[0].input.ServerSideEncryption).toBe('AES256');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads objects back as buffers', async () => {
    await driver.put('org-1/k', Buffer.from('payload'), 'text/plain');
    expect((await driver.get('org-1/k')).toString()).toBe('payload');
  });

  it('reports existence through HeadObject and treats NotFound as false', async () => {
    expect(await driver.exists('org-1/missing')).toBe(false);
    await driver.put('org-1/present', Buffer.from('x'), 'text/plain');
    expect(await driver.exists('org-1/present')).toBe(true);
  });

  it('rethrows unexpected head errors', async () => {
    jest.spyOn(client, 'send').mockRejectedValueOnce(new Error('access denied'));
    await expect(driver.exists('org-1/k')).rejects.toThrow('access denied');
  });

  it('deletes objects', async () => {
    await driver.put('org-1/k', Buffer.from('x'), 'text/plain');
    await driver.delete('org-1/k');
    expect(client.sent.at(-1)?.name).toBe('DeleteObjectCommand');
    expect(await driver.exists('org-1/k')).toBe(false);
  });

  it('presigns GET urls for the configured bucket', async () => {
    const url = await driver.getSignedUrl('org-1/k', 600);
    expect(url).toBe('https://signed.example/org-1/k?e=600');
  });

  it('recognises not found errors by name or status code', () => {
    expect(isNotFound({ name: 'NoSuchKey' })).toBe(true);
    expect(isNotFound({ $metadata: { httpStatusCode: 404 } })).toBe(true);
    expect(isNotFound(new Error('boom'))).toBe(false);
  });
});

describe('storageDriverFactory', () => {
  const local = {} as LocalStorageDriver;
  const config = (values: Record<string, string | undefined>) =>
    ({ get: (key: string) => values[key] }) as unknown as ConfigService;

  it('selects the local driver by default', () => {
    expect(storageDriverFactory(config({ 'storage.driver': 'local' }), local, null)).toBe(local);
  });

  it('selects the S3 driver when configured', () => {
    const driver = storageDriverFactory(
      config({ 'storage.driver': 's3', 'storage.s3.bucket': 'b' }),
      local,
      new FakeS3Client(),
    );
    expect(driver).toBeInstanceOf(S3StorageDriver);
  });

  it('fails fast when the bucket is missing', () => {
    expect(() =>
      storageDriverFactory(config({ 'storage.driver': 's3' }), local, new FakeS3Client()),
    ).toThrow('S3_BUCKET');
  });
});
