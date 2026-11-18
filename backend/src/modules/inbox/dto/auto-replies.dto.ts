import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { AutoReplyMatch, Priority } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { ReplyTemplateDto } from './reply.dto';

export const AUTO_REPLY_RESPONSE_TYPES = ['TEXT', 'TEMPLATE', 'INTERACTIVE'] as const;
export type AutoReplyResponseType = (typeof AUTO_REPLY_RESPONSE_TYPES)[number];

export class AutoReplyResponseDto {
  @ApiProperty({ enum: AUTO_REPLY_RESPONSE_TYPES })
  @IsIn(AUTO_REPLY_RESPONSE_TYPES)
  type!: AutoReplyResponseType;

  @ApiPropertyOptional({ description: 'Handlebars text rendered with the contact context' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ type: ReplyTemplateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReplyTemplateDto)
  template?: ReplyTemplateDto;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  interactive?: Record<string, unknown>;
}

export class AutoReplyActionsDto {
  @ApiPropertyOptional({ type: [String], description: 'Contact tag names, created when missing' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(64, { each: true })
  addTags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignTeamId?: string;

  @ApiPropertyOptional({ enum: Object.values(Priority) })
  @IsOptional()
  @IsEnum(Priority)
  setPriority?: Priority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  markResolved?: boolean;
}

export class CreateAutoReplyDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: Object.values(AutoReplyMatch) })
  @IsEnum(AutoReplyMatch)
  matchType!: AutoReplyMatch;

  @ApiPropertyOptional({ type: [String], description: 'Required for every type except ANY' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(200, { each: true })
  keywords?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Empty means every channel' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  channelIds?: string[];

  @ApiProperty({ type: AutoReplyResponseDto })
  @ValidateNested()
  @Type(() => AutoReplyResponseDto)
  response!: AutoReplyResponseDto;

  @ApiPropertyOptional({ default: 100, description: 'Lower numbers are evaluated first' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  priority?: number;

  @ApiPropertyOptional({ default: 60, description: 'Per conversation, 0 disables the cooldown' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10080)
  cooldownMinutes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  onlyOutsideBusinessHours?: boolean;

  @ApiPropertyOptional({ type: AutoReplyActionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AutoReplyActionsDto)
  actions?: AutoReplyActionsDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateAutoReplyDto extends PartialType(CreateAutoReplyDto) {}

export class ListAutoRepliesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  isActive?: boolean;
}

export class TestAutoReplyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ description: 'Button or list reply id to test' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  replyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  replyTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  channelId?: string;
}
