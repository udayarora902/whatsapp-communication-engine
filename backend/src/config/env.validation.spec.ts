import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { productionConfigErrors, validateEnv } from './env.validation';

const base = {
  DATABASE_URL: 'postgresql://localhost/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
};

function production(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...base,
    NODE_ENV: 'production',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    META_APP_SECRET: 'real-meta-app-secret-value',
    META_WEBHOOK_VERIFY_TOKEN: 'real-verify-token-value',
    EXPOSE_DEV_TOKENS: 'false',
    ...overrides,
  };
}

describe('validateEnv', () => {
  it('accepts a minimal development configuration', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'development' })).not.toThrow();
  });

  it('keeps development permissive about placeholders and dev tokens', () => {
    expect(() =>
      validateEnv({ ...base, NODE_ENV: 'test', EXPOSE_DEV_TOKENS: 'true', ENCRYPTION_KEY: 'x' }),
    ).not.toThrow();
  });

  it('rejects short JWT secrets in every environment', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET|32/,
    );
  });

  it('accepts a fully configured production environment', () => {
    expect(productionConfigErrors(production())).toEqual([]);
    expect(() => validateEnv(production())).not.toThrow();
  });

  it('requires a base64 32 byte encryption key in production', () => {
    expect(productionConfigErrors(production({ ENCRYPTION_KEY: undefined }))).toContain(
      'ENCRYPTION_KEY must be a base64 encoded 32 byte key',
    );
    expect(
      productionConfigErrors(production({ ENCRYPTION_KEY: randomBytes(16).toString('base64') })),
    ).toHaveLength(1);
    expect(
      productionConfigErrors(production({ ENCRYPTION_KEY: 'not base64 at all!' })),
    ).toHaveLength(1);
  });

  it('refuses example JWT secrets in production', () => {
    const errors = productionConfigErrors(
      production({
        JWT_ACCESS_SECRET: 'change-me-access-secret-at-least-32-chars',
        JWT_REFRESH_SECRET: 'change-me-refresh-secret-at-least-32-chars',
      }),
    );
    expect(errors).toHaveLength(2);
  });

  it('refuses identical access and refresh secrets in production', () => {
    const same = 'c'.repeat(40);
    expect(
      productionConfigErrors(production({ JWT_ACCESS_SECRET: same, JWT_REFRESH_SECRET: same })),
    ).toContain('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  });

  it('requires non default Meta secrets in production', () => {
    const errors = productionConfigErrors(
      production({ META_APP_SECRET: '', META_WEBHOOK_VERIFY_TOKEN: 'change-me' }),
    );
    expect(errors).toEqual([
      'META_APP_SECRET must be set to a non default value',
      'META_WEBHOOK_VERIFY_TOKEN must be set to a non default value',
    ]);
  });

  it('refuses EXPOSE_DEV_TOKENS in production', () => {
    expect(productionConfigErrors(production({ EXPOSE_DEV_TOKENS: 'true' }))).toEqual([
      'EXPOSE_DEV_TOKENS must not be enabled in production',
    ]);
    expect(() => validateEnv(production({ EXPOSE_DEV_TOKENS: '1' }))).toThrow(/EXPOSE_DEV_TOKENS/);
  });

  it('reports every production problem in one error', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /ENCRYPTION_KEY.*META_APP_SECRET.*META_WEBHOOK_VERIFY_TOKEN/,
    );
  });
});
