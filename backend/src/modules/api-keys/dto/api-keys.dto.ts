import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDate,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';
import { API_KEY_SCOPES } from '../../rbac/permissions.catalog';
import { isValidIpOrCidr } from '../ip-allowlist';

export const MAX_ALLOWED_IPS = 50;

export function IsIpOrCidr(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isIpOrCidr',
      target: target.constructor,
      propertyName: String(propertyName),
      options: {
        message: 'each allowedIps entry must be an IPv4 or IPv6 address or CIDR range',
        ...options,
      },
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isValidIpOrCidr(value),
      },
    });
  };
}

export class CreateApiKeyDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiProperty({ enum: API_KEY_SCOPES, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  scopes!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;

  @ApiPropertyOptional({ default: 600 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(10000)
  rateLimitPerMinute?: number;

  @ApiPropertyOptional({
    description: 'IPv4, IPv6 or CIDR entries. Empty or omitted allows any address.',
    example: ['203.0.113.10', '10.0.0.0/8', '2001:db8::/32'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALLOWED_IPS)
  @IsIpOrCidr({ each: true })
  allowedIps?: string[];
}

export class UpdateApiKeyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ enum: API_KEY_SCOPES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  scopes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(10000)
  rateLimitPerMinute?: number;

  @ApiPropertyOptional({
    description: 'Replaces the allowlist. An empty array removes the restriction.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALLOWED_IPS)
  @IsIpOrCidr({ each: true })
  allowedIps?: string[];
}
