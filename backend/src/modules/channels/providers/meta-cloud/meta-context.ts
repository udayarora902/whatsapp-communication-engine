import { ProviderError } from '../provider.errors';
import { ProviderContext } from '../provider.interface';

export const META_ACCESS_TOKEN_KIND = 'access_token';

// Guards that turn missing channel configuration into terminal provider errors, so processors
// dead-letter the job instead of retrying a call that can never succeed.
export function metaToken(ctx: ProviderContext): string {
  const token = ctx.credentials[META_ACCESS_TOKEN_KIND];
  if (!token) {
    throw new ProviderError('Channel has no access token', {
      code: 'TOKEN_EXPIRED',
      kind: 'TERMINAL',
    });
  }
  return token;
}

export function requireExternalId(ctx: ProviderContext): string {
  if (!ctx.externalId) {
    throw new ProviderError('Channel has no phone number id', {
      code: 'INVALID_PARAMETER',
      kind: 'TERMINAL',
    });
  }
  return ctx.externalId;
}

export function requireWabaId(ctx: ProviderContext): string {
  if (!ctx.wabaId) {
    throw new ProviderError('Channel has no WhatsApp Business Account id', {
      code: 'INVALID_PARAMETER',
      kind: 'TERMINAL',
    });
  }
  return ctx.wabaId;
}
