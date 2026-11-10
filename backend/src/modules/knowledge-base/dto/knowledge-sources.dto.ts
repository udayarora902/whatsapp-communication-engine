import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KnowledgeSourceType, KnowledgeStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const INLINE_SOURCE_TYPES = ['TEXT', 'MARKDOWN', 'FAQ', 'URL'] as const;
export const UPLOAD_SOURCE_TYPES = ['PDF', 'DOCX'] as const;
export const MAX_INLINE_CONTENT_CHARS = 500_000;

export class FaqEntryDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  question!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  answer!: string;
}

export class CreateKnowledgeSourceDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @ApiProperty({ enum: INLINE_SOURCE_TYPES })
  @IsIn(INLINE_SOURCE_TYPES)
  type!: (typeof INLINE_SOURCE_TYPES)[number];

  @ApiPropertyOptional({ description: 'Inline content for TEXT and MARKDOWN sources' })
  @ValidateIf((o: CreateKnowledgeSourceDto) => o.type === 'TEXT' || o.type === 'MARKDOWN')
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_INLINE_CONTENT_CHARS)
  content?: string;

  @ApiPropertyOptional({ description: 'Public https url for URL sources' })
  @ValidateIf((o: CreateKnowledgeSourceDto) => o.type === 'URL')
  @IsUrl({ require_protocol: true, protocols: ['https', 'http'] })
  @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional({
    type: [FaqEntryDto],
    description: 'Question and answer pairs for FAQ sources',
  })
  @ValidateIf((o: CreateKnowledgeSourceDto) => o.type === 'FAQ')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => FaqEntryDto)
  faq?: FaqEntryDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UploadKnowledgeSourceDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @ApiProperty({ enum: UPLOAD_SOURCE_TYPES })
  @IsIn(UPLOAD_SOURCE_TYPES)
  type!: (typeof UPLOAD_SOURCE_TYPES)[number];
}

export class UpdateKnowledgeSourceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_INLINE_CONTENT_CHARS)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['https', 'http'] })
  @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional({ type: [FaqEntryDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => FaqEntryDto)
  faq?: FaqEntryDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class ListKnowledgeSourcesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: KnowledgeStatus })
  @IsOptional()
  @IsEnum(KnowledgeStatus)
  status?: KnowledgeStatus;

  @ApiPropertyOptional({ enum: KnowledgeSourceType })
  @IsOptional()
  @IsEnum(KnowledgeSourceType)
  type?: KnowledgeSourceType;
}

export class SearchKnowledgeDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  query!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  sourceIds?: string[];

  @ApiPropertyOptional({ default: 5, minimum: 1, maximum: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  topK?: number;
}
