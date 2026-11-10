import { SetMetadata } from '@nestjs/common';
import { IDEMPOTENT_KEY } from './idempotency.interceptor';

export const Idempotent = (scope: string) => SetMetadata(IDEMPOTENT_KEY, scope);
