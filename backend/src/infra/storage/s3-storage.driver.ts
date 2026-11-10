import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageDriver, StoredObject } from './storage.types';

// The driver only needs `send`, which lets unit tests pass a fake without aws-sdk-client-mock.
export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export type PresignFn = (
  client: S3ClientLike,
  command: GetObjectCommand,
  expiresInSeconds: number,
) => Promise<string>;

export interface S3DriverOptions {
  bucket: string;
  presign?: PresignFn;
}

export interface S3ConnectionConfig {
  endpoint?: string;
  bucket?: string;
  region?: string;
  accessKey?: string;
  secretKey?: string;
}

const defaultPresign: PresignFn = (client, command, expiresIn) =>
  getSignedUrl(client as S3Client, command, { expiresIn });

interface BodyLike {
  transformToByteArray(): Promise<Uint8Array>;
}

export class S3StorageDriver implements StorageDriver {
  private readonly bucket: string;
  private readonly presign: PresignFn;

  constructor(
    private readonly client: S3ClientLike,
    options: S3DriverOptions,
  ) {
    this.bucket = options.bucket;
    this.presign = options.presign ?? defaultPresign;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
        ServerSideEncryption: 'AES256',
      }),
    );
    return { key, size: body.length, contentType };
  }

  // ContentLength is set from the file size so the SDK can stream the body in a single request.
  async putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    const { size } = await stat(filePath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: createReadStream(filePath),
        ContentType: contentType,
        ContentLength: size,
        ServerSideEncryption: 'AES256',
      }),
    );
    return { key, size, contentType };
  }

  async get(key: string): Promise<Buffer> {
    const result = (await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    )) as { Body?: BodyLike };
    if (!result.Body) {
      throw new Error('Storage object has no body');
    }
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (isNotFound(error)) {
        return false;
      }
      throw error;
    }
  }

  getSignedUrl(key: string, expiresInSeconds: number): Promise<string> {
    return this.presign(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      expiresInSeconds,
    );
  }
}

export function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

// A custom endpoint means MinIO or Cloudflare R2, both of which need path style addressing.
export function createS3Client(config: S3ConnectionConfig): S3Client {
  const credentials =
    config.accessKey && config.secretKey
      ? { accessKeyId: config.accessKey, secretAccessKey: config.secretKey }
      : undefined;
  return new S3Client({
    region: config.region ?? 'us-east-1',
    endpoint: config.endpoint,
    forcePathStyle: Boolean(config.endpoint),
    credentials,
  });
}
