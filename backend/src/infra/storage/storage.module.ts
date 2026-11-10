import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LocalStorageDriver } from './local-storage.driver';
import { createS3Client, S3ClientLike, S3ConnectionConfig, S3StorageDriver } from './s3-storage.driver';
import { StorageService } from './storage.service';
import { S3_CLIENT, STORAGE_DRIVER, StorageDriver } from './storage.types';

function isS3(config: ConfigService): boolean {
  return config.get<string>('storage.driver') === 's3';
}

// The S3 client is its own provider so tests can override S3_CLIENT with a fake.
export function storageDriverFactory(
  config: ConfigService,
  local: LocalStorageDriver,
  client: S3ClientLike | null,
): StorageDriver {
  if (!isS3(config)) {
    return local;
  }
  const bucket = config.get<string>('storage.s3.bucket');
  if (!bucket || !client) {
    throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET to be set');
  }
  return new S3StorageDriver(client, { bucket });
}

@Global()
@Module({
  providers: [
    LocalStorageDriver,
    {
      provide: S3_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): S3ClientLike | null =>
        isS3(config)
          ? createS3Client(config.get<S3ConnectionConfig>('storage.s3') ?? {})
          : null,
    },
    {
      provide: STORAGE_DRIVER,
      inject: [ConfigService, LocalStorageDriver, S3_CLIENT],
      useFactory: storageDriverFactory,
    },
    StorageService,
  ],
  exports: [StorageService, LocalStorageDriver],
})
export class StorageModule {}
