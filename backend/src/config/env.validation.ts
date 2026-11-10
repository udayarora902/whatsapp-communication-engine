import { plainToInstance, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Min, MinLength, validateSync } from 'class-validator';

enum Environment {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  PORT = 3000;

  @IsString()
  @MinLength(1)
  DATABASE_URL!: string;

  @IsString()
  @MinLength(1)
  REDIS_URL!: string;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET!: string;

  @IsString()
  @IsOptional()
  ENCRYPTION_KEY?: string;
}

// Values shipped in .env.example and configuration defaults. A production deployment that still
// carries one of them was never configured, so startup is refused.
const PLACEHOLDER_SECRETS = new Set([
  'change-me',
  'change-me-access-secret-at-least-32-chars',
  'change-me-refresh-secret-at-least-32-chars',
  'change-me-verify-token',
  'test-access-secret-test-access-secret-0001',
  'test-refresh-secret-test-refresh-secret-01',
  'test-verify-token',
  'test-app-secret',
]);

function text(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  return typeof value === 'string' ? value.trim() : '';
}

function looksLikePlaceholder(value: string): boolean {
  return PLACEHOLDER_SECRETS.has(value) || /change-?me/i.test(value);
}

function isBase64Key32(value: string): boolean {
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(value)) {
    return false;
  }
  return Buffer.from(value, 'base64').length === 32;
}

// Production only rules. They return messages instead of throwing so every problem is reported in
// one startup attempt.
export function productionConfigErrors(config: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const encryptionKey = text(config, 'ENCRYPTION_KEY');
  if (!isBase64Key32(encryptionKey)) {
    errors.push('ENCRYPTION_KEY must be a base64 encoded 32 byte key');
  }
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    const value = text(config, key);
    if (value.length < 32 || looksLikePlaceholder(value)) {
      errors.push(`${key} must be at least 32 characters and not an example value`);
    }
  }
  if (
    text(config, 'JWT_ACCESS_SECRET') !== '' &&
    text(config, 'JWT_ACCESS_SECRET') === text(config, 'JWT_REFRESH_SECRET')
  ) {
    errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  }
  for (const key of ['META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN']) {
    const value = text(config, key);
    if (value === '' || looksLikePlaceholder(value)) {
      errors.push(`${key} must be set to a non default value`);
    }
  }
  const exposeDevTokens = text(config, 'EXPOSE_DEV_TOKENS').toLowerCase();
  if (exposeDevTokens === 'true' || exposeDevTokens === '1') {
    errors.push('EXPOSE_DEV_TOKENS must not be enabled in production');
  }
  return errors;
}

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  const messages = errors.map((e) => Object.values(e.constraints ?? {}).join(', '));
  if (validated.NODE_ENV === Environment.Production) {
    messages.push(...productionConfigErrors(config));
  }
  if (messages.length > 0) {
    throw new Error(`Invalid environment configuration: ${messages.join('; ')}`);
  }
  return config;
}
