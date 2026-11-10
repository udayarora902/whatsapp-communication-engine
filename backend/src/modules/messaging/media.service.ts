import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { LocalStorageDriver } from '../../infra/storage/local-storage.driver';
import { StorageService } from '../../infra/storage/storage.service';

// Minimal shape of a multer file. Declared here so the project does not depend on @types/multer.
export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

export const ALLOWED_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/3gpp',
  'audio/aac',
  'audio/mp4',
  'audio/mpeg',
  'audio/amr',
  'audio/ogg',
  'application/pdf',
  'application/vnd.ms-powerpoint',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
]);

const ORG_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i;

export interface UploadResult {
  storageKey: string;
  mimeType: string;
  size: number;
  url: string;
}

@Injectable()
export class MediaService {
  constructor(
    private readonly storage: StorageService,
    private readonly localDriver: LocalStorageDriver,
  ) {}

  async upload(organizationId: string, file: UploadedFileLike | undefined): Promise<UploadResult> {
    if (!file || !file.buffer) {
      throw new ValidationDomainError('A file field named "file" is required');
    }
    const mimeType = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MEDIA_TYPES.has(mimeType)) {
      throw new ValidationDomainError(`Unsupported media type ${mimeType}`, {
        allowed: Array.from(ALLOWED_MEDIA_TYPES),
      });
    }
    if (file.size > MAX_MEDIA_BYTES || file.buffer.length > MAX_MEDIA_BYTES) {
      throw new ValidationDomainError('File exceeds the 16 MB limit');
    }
    const key = this.storage.buildKey(organizationId, 'media', file.originalname || 'upload');
    const stored = await this.storage.put(key, file.buffer, mimeType);
    return {
      storageKey: stored.key,
      mimeType,
      size: stored.size,
      url: await this.storage.getSignedUrl(stored.key, 3600),
    };
  }

  async signedUrl(
    organizationId: string,
    storageKey: string,
    expiresInSeconds = 900,
  ): Promise<string> {
    this.storage.assertTenantKey(organizationId, storageKey);
    return this.storage.getSignedUrl(storageKey, expiresInSeconds);
  }

  // Serves objects written by the local driver. The signature proves the url came from us and
  // the org prefix check stops arbitrary paths from being read even with a valid signature.
  async serveLocal(
    key: string,
    expires: string,
    signature: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    const expiresAt = Number(expires);
    if (!key || !Number.isFinite(expiresAt) || !signature) {
      throw new DomainError(
        'MEDIA_URL_INVALID',
        'Missing media url parameters',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!ORG_PREFIX.test(key) || key.includes('..')) {
      throw new DomainError('MEDIA_URL_INVALID', 'Invalid storage key', HttpStatus.BAD_REQUEST);
    }
    if (!this.localDriver.verifySignature(key, expiresAt, signature)) {
      throw new DomainError(
        'MEDIA_URL_INVALID',
        'Media url is invalid or expired',
        HttpStatus.FORBIDDEN,
      );
    }
    if (!(await this.storage.exists(key))) {
      throw new DomainError('NOT_FOUND', 'Media not found', HttpStatus.NOT_FOUND);
    }
    const body = await this.storage.get(key);
    return { body, contentType: await this.readContentType(key) };
  }

  private async readContentType(key: string): Promise<string> {
    try {
      const meta = JSON.parse((await this.storage.get(`${key}.meta.json`)).toString('utf8')) as {
        contentType?: string;
      };
      return meta.contentType ?? 'application/octet-stream';
    } catch {
      return 'application/octet-stream';
    }
  }
}
