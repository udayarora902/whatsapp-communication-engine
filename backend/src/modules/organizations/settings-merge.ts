import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

type JsonObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Settings updates merge into the stored object: nested objects merge key by key, while arrays,
// primitives and null replace the stored value. Sections a client did not send stay untouched.
export function mergeSettings(current: unknown, patch: JsonObject): JsonObject {
  const base: JsonObject = isPlainObject(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(patch)) {
    base[key] =
      isPlainObject(value) && isPlainObject(base[key]) ? mergeSettings(base[key], value) : value;
  }
  return base;
}

export function readEvolutionEnabled(settings: unknown): unknown {
  const channels = isPlainObject(settings) ? settings.channels : undefined;
  return isPlainObject(channels) ? channels.evolutionEnabled : undefined;
}

// channels.evolutionEnabled unlocks the unofficial WhatsApp adapter (ADR 0004), so only platform
// administrators may change it. Sending the current value unchanged is allowed.
export function assertPlatformKeysUnchanged(
  current: unknown,
  merged: JsonObject,
  isPlatformAdmin: boolean,
): void {
  if (isPlatformAdmin) {
    return;
  }
  if (readEvolutionEnabled(merged) !== readEvolutionEnabled(current)) {
    throw new DomainError(
      'PLATFORM_ADMIN_REQUIRED',
      'Only platform administrators can change channels.evolutionEnabled',
      HttpStatus.FORBIDDEN,
    );
  }
}
