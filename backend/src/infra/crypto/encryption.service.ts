import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export interface EncryptedPayload {
  ciphertext: string;
  keyVersion: number;
}

@Injectable()
export class EncryptionService {
  private readonly logger = new Logger(EncryptionService.name);
  private readonly keys: Map<number, Buffer> = new Map();
  readonly currentVersion = 1;

  constructor(config: ConfigService) {
    const raw = config.get<string>('encryptionKey');
    if (!raw) {
      this.logger.warn('ENCRYPTION_KEY is not set, deriving an ephemeral development key');
    }
    this.keys.set(this.currentVersion, this.deriveKey(raw || 'development-only-key'));
  }

  encrypt(plaintext: string, version = this.currentVersion): EncryptedPayload {
    const key = this.requireKey(version);
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const packed = Buffer.concat([iv, tag, encrypted]).toString('base64');
    return { ciphertext: `v${version}.${packed}`, keyVersion: version };
  }

  decrypt(ciphertext: string): string {
    const [versionPart, packed] = ciphertext.split('.', 2);
    const version = Number(versionPart.replace('v', ''));
    const key = this.requireKey(version);
    const buffer = Buffer.from(packed, 'base64');
    const iv = buffer.subarray(0, IV_LENGTH);
    const tag = buffer.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const data = buffer.subarray(IV_LENGTH + TAG_LENGTH);
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  encryptJson(value: unknown): EncryptedPayload {
    return this.encrypt(JSON.stringify(value));
  }

  decryptJson<T>(ciphertext: string): T {
    return JSON.parse(this.decrypt(ciphertext)) as T;
  }

  private requireKey(version: number): Buffer {
    const key = this.keys.get(version);
    if (!key) {
      throw new Error(`Encryption key version ${version} is not available`);
    }
    return key;
  }

  private deriveKey(raw: string): Buffer {
    if (/^[A-Za-z0-9+/=]{43,44}$/.test(raw)) {
      const decoded = Buffer.from(raw, 'base64');
      if (decoded.length === 32) {
        return decoded;
      }
    }
    return createHash('sha256').update(raw).digest();
  }
}
