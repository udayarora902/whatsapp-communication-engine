export interface StoredObject {
  key: string;
  size: number;
  contentType: string;
}

export interface StorageDriver {
  put(key: string, body: Buffer, contentType: string): Promise<StoredObject>;
  // Uploads a file from local disk without loading it into memory, used for large generated archives.
  putFile(key: string, filePath: string, contentType: string): Promise<StoredObject>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  getSignedUrl(key: string, expiresInSeconds: number): Promise<string>;
}

export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');
export const S3_CLIENT = Symbol('S3_CLIENT');
