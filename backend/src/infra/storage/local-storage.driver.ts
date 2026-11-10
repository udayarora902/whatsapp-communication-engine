import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve } from 'node:path';
import { HashingService } from '../crypto/hashing.service';
import { StorageDriver, StoredObject } from './storage.types';

@Injectable()
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;
  private readonly appUrl: string;
  private readonly signingSecret: string;

  constructor(
    config: ConfigService,
    private readonly hashing: HashingService,
  ) {
    this.root = resolve(config.get<string>('storage.localPath') ?? './storage');
    this.appUrl = config.get<string>('appUrl') ?? 'http://localhost:3000';
    this.signingSecret = config.getOrThrow<string>('auth.accessSecret');
  }

  async put(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const path = this.resolvePath(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    await writeFile(`${path}.meta.json`, JSON.stringify({ contentType }));
    return { key, size: body.length, contentType };
  }

  async putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    const path = this.resolvePath(key);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(filePath, path);
    await writeFile(`${path}.meta.json`, JSON.stringify({ contentType }));
    const { size } = await stat(path);
    return { key, size, contentType };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolvePath(key));
  }

  async delete(key: string): Promise<void> {
    const path = this.resolvePath(key);
    await rm(path, { force: true });
    await rm(`${path}.meta.json`, { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.resolvePath(key));
      return true;
    } catch {
      return false;
    }
  }

  async getSignedUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const signature = this.hashing.hmacSha256(this.signingSecret, `${key}:${expires}`);
    const params = new URLSearchParams({ key, expires: String(expires), signature });
    return `${this.appUrl}/api/v1/media/local?${params.toString()}`;
  }

  verifySignature(key: string, expires: number, signature: string): boolean {
    if (expires < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const expected = this.hashing.hmacSha256(this.signingSecret, `${key}:${expires}`);
    return this.hashing.safeEqual(expected, signature);
  }

  private resolvePath(key: string): string {
    const safe = normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    const full = resolve(join(this.root, safe));
    if (!full.startsWith(this.root)) {
      throw new Error('Invalid storage key');
    }
    return full;
  }
}
