import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const REPLY_TYPES = [
  'TEXT',
  'TEMPLATE',
  'IMAGE',
  'VIDEO',
  'DOCUMENT',
  'AUDIO',
  'INTERACTIVE',
] as const;

export type ReplyType = (typeof REPLY_TYPES)[number];

export class ReplyTemplateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(512)
  name!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(16)
  language!: string;

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  components?: Array<Record<string, unknown>>;
}

export class ReplyMediaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(512)
  storageKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  caption?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  mimeType?: string;
}

export class ReplyDto {
  @ApiProperty({ enum: REPLY_TYPES })
  @IsIn(REPLY_TYPES)
  type!: ReplyType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ type: ReplyTemplateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReplyTemplateDto)
  template?: ReplyTemplateDto;

  @ApiPropertyOptional({ type: ReplyMediaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReplyMediaDto)
  media?: ReplyMediaDto;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  interactive?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Client supplied key to deduplicate retries' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}
