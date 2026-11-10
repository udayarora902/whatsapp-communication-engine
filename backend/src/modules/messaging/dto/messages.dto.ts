import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MessageDirection, MessageStatus, MessageType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { OutboundMessageType } from '../messaging.contracts';

export const OUTBOUND_TYPES: OutboundMessageType[] = [
  'TEXT',
  'TEMPLATE',
  'IMAGE',
  'VIDEO',
  'DOCUMENT',
  'AUDIO',
  'STICKER',
  'INTERACTIVE',
  'LOCATION',
];

const PARAMETER_TYPES = [
  'text',
  'image',
  'video',
  'document',
  'payload',
  'currency',
  'date_time',
] as const;

export class TemplateParameterDto {
  @ApiProperty({ enum: PARAMETER_TYPES })
  @IsIn(PARAMETER_TYPES)
  type!: (typeof PARAMETER_TYPES)[number];

  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  value!: string;
}

export class TemplateComponentDto {
  @ApiProperty({ enum: ['header', 'body', 'button'] })
  @IsIn(['header', 'body', 'button'])
  type!: 'header' | 'body' | 'button';

  @ApiPropertyOptional({ description: 'Button sub type, for example quick_reply or url' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  subType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9)
  index?: number;

  @ApiProperty({ type: [TemplateParameterDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TemplateParameterDto)
  parameters!: TemplateParameterDto[];
}

export class TemplateRefDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[a-z0-9_]{1,512}$/)
  name!: string;

  @ApiProperty({ example: 'en_US' })
  @IsString()
  @MaxLength(16)
  language!: string;

  @ApiPropertyOptional({ type: [TemplateComponentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentDto)
  components?: TemplateComponentDto[];
}

export class MediaRefDto {
  @ApiPropertyOptional({ description: 'Storage key returned by POST /media' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  storageKey?: string;

  @ApiPropertyOptional({ description: 'Public https url of the media' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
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
  @MaxLength(240)
  filename?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;
}

export class LocationDto {
  @ApiProperty()
  @IsLatitude()
  latitude!: number;

  @ApiProperty()
  @IsLongitude()
  longitude!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  address?: string;
}

export class SendMessageDto {
  @ApiProperty()
  @IsUUID()
  channelId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ description: 'Used when contactId is omitted. Normalized to E.164.' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneE164?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @ApiProperty({ enum: OUTBOUND_TYPES })
  @IsIn(OUTBOUND_TYPES)
  type!: OutboundMessageType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ type: TemplateRefDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TemplateRefDto)
  template?: TemplateRefDto;

  @ApiPropertyOptional({ type: MediaRefDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MediaRefDto)
  media?: MediaRefDto;

  @ApiPropertyOptional({ description: 'Raw WhatsApp interactive object' })
  @IsOptional()
  @IsObject()
  interactive?: Record<string, unknown>;

  @ApiPropertyOptional({ type: LocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;

  @ApiPropertyOptional({ description: 'Client supplied key; replays return the original message' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ description: 'Bypass the opt in check for transactional messages' })
  @IsOptional()
  @IsBoolean()
  skipConsentCheck?: boolean;
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ description: 'Full text search over the message body' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: MessageType })
  @IsOptional()
  @IsEnum(MessageType)
  type?: MessageType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ enum: MessageStatus })
  @IsOptional()
  @IsEnum(MessageStatus)
  status?: MessageStatus;

  @ApiPropertyOptional({ enum: MessageDirection })
  @IsOptional()
  @IsEnum(MessageDirection)
  direction?: MessageDirection;

  @ApiPropertyOptional({ description: 'Created at or after (ISO 8601)' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'Created before (ISO 8601)' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional({ description: 'Message id of the last item from the previous page' })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;
}
