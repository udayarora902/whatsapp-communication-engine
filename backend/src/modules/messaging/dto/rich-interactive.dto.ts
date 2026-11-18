import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

// Bounds here only cap payload size. Meta limits (button counts, title lengths, row totals) are
// enforced by rich-content.validator.ts so callers get 422 with every violation listed.

export class InteractiveHeaderDto {
  @ApiProperty({ enum: ['text', 'image', 'video', 'document'] })
  @IsIn(['text', 'image', 'video', 'document'])
  type!: 'text' | 'image' | 'video' | 'document';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  text?: string;

  @ApiPropertyOptional({ description: 'Public https url for media headers' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(240)
  filename?: string;
}

export class ReplyButtonDto {
  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  id!: string;

  @ApiProperty({ description: 'At most 20 characters' })
  @IsString()
  @MaxLength(1024)
  title!: string;
}

abstract class BodyFooterDto {
  @ApiProperty()
  @IsString()
  @MaxLength(8192)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  footer?: string;
}

export class ButtonsMessageDto extends BodyFooterDto {
  @ApiPropertyOptional({ type: InteractiveHeaderDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InteractiveHeaderDto)
  header?: InteractiveHeaderDto;

  @ApiProperty({ type: [ReplyButtonDto], description: 'One to three reply buttons' })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ReplyButtonDto)
  buttons!: ReplyButtonDto[];
}

export class ListRowDto {
  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  id!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  description?: string;
}

export class ListSectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  title?: string;

  @ApiProperty({ type: [ListRowDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ListRowDto)
  rows!: ListRowDto[];
}

export class ListMessageDto extends BodyFooterDto {
  @ApiPropertyOptional({ description: 'Text header' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  header?: string;

  @ApiProperty({ description: 'Label of the button that opens the list, at most 20 characters' })
  @IsString()
  @MaxLength(1024)
  buttonText!: string;

  @ApiProperty({ type: [ListSectionDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ListSectionDto)
  sections!: ListSectionDto[];
}

export class CtaUrlMessageDto extends BodyFooterDto {
  @ApiPropertyOptional({ type: InteractiveHeaderDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InteractiveHeaderDto)
  header?: InteractiveHeaderDto;

  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  displayText!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  url!: string;
}

export class LocationRequestMessageDto {
  @ApiProperty()
  @IsString()
  @MaxLength(8192)
  body!: string;
}

export class FlowMessageDto extends BodyFooterDto {
  @ApiProperty({ description: 'WhatsAppFlow id from /whatsapp-flows' })
  @IsUUID()
  flowId!: string;

  @ApiProperty({ description: 'Call to action button label, at most 20 characters' })
  @IsString()
  @MaxLength(1024)
  flowCta!: string;

  @ApiPropertyOptional({ description: 'Defaults to flow:{flowId}:{random}' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  flowToken?: string;

  @ApiPropertyOptional({ description: 'Text header' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  header?: string;

  @ApiPropertyOptional({ enum: ['navigate', 'data_exchange'], default: 'navigate' })
  @IsOptional()
  @IsIn(['navigate', 'data_exchange'])
  flowAction?: 'navigate' | 'data_exchange';

  @ApiPropertyOptional({ description: 'First screen id for navigate flows' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  screen?: string;

  @ApiPropertyOptional({ description: 'Initial data for the first screen' })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}
