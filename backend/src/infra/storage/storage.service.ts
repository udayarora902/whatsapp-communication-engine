import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { STORAGE_DRIVER, StorageDriver, StoredObject } from './storage.types';

@Injectable()
export class StorageService {
  constructor(@Inject(STORAGE_DRIVER) private readonly driver: StorageDriver) {}

  buildKey(organizationId: string, scope: string, filename: string): string {
    const ext = extname(filename).toLowerCase().slice(0, 10);
    const date = new Date().toISOString().slice(0, 10);
    return `${organizationId}/${scope}/${date}/${randomUUID()}${ext}`;
  }

  put(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    return this.driver.put(key, body, contentType);
  }

  putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    return this.driver.putFile(key, filePath, contentType);
  }

  get(key: string): Promise<Buffer> {
    return this.driver.get(key);
  }

  delete(key: string): Promise<void> {
    return this.driver.delete(key);
  }

  exists(key: string): Promise<boolean> {
    return this.driver.exists(key);
  }

  getSignedUrl(key: string, expiresInSeconds = 900): Promise<string> {
    return this.driver.getSignedUrl(key, expiresInSeconds);
  }

  assertTenantKey(organizationId: string, key: string): void {
    if (!key.startsWith(`${organizationId}/`)) {
      throw new Error('Storage key does not belong to this organization');
    }
  }
}
