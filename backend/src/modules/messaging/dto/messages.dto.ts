import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsLatitude,
  IsLongitude,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { OutboundMessageType } from '../messaging.contracts';
import { CatalogMessageDto, ProductListMessageDto, ProductMessageDto } from './rich-commerce.dto';
import { ContactCardDto, ReactionMessageDto } from './rich-contacts.dto';
import {
  ButtonsMessageDto,
  CtaUrlMessageDto,
  FlowMessageDto,
  ListMessageDto,
  LocationRequestMessageDto,
} from './rich-interactive.dto';
import { TemplateRefDto } from './template-message.dto';

export { ListMessagesQueryDto } from './list-messages.dto';
export { TemplateComponentDto, TemplateParameterDto, TemplateRefDto } from './template-message.dto';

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
  'BUTTONS',
  'LIST',
  'CTA_URL',
  'PRODUCT',
  'PRODUCT_LIST',
  'CATALOG',
  'LOCATION_REQUEST',
  'FLOW',
  'REACTION',
  'CONTACTS',
];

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

  @ApiPropertyOptional({ type: ButtonsMessageDto, description: 'Content for type BUTTONS' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ButtonsMessageDto)
  buttons?: ButtonsMessageDto;

  @ApiPropertyOptional({ type: ListMessageDto, description: 'Content for type LIST' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ListMessageDto)
  list?: ListMessageDto;

  @ApiPropertyOptional({ type: CtaUrlMessageDto, description: 'Content for type CTA_URL' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CtaUrlMessageDto)
  ctaUrl?: CtaUrlMessageDto;

  @ApiPropertyOptional({ type: ProductMessageDto, description: 'Content for type PRODUCT' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProductMessageDto)
  product?: ProductMessageDto;

  @ApiPropertyOptional({ type: ProductListMessageDto, description: 'Content for PRODUCT_LIST' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProductListMessageDto)
  productList?: ProductListMessageDto;

  @ApiPropertyOptional({ type: CatalogMessageDto, description: 'Content for type CATALOG' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CatalogMessageDto)
  catalog?: CatalogMessageDto;

  @ApiPropertyOptional({ type: LocationRequestMessageDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationRequestMessageDto)
  locationRequest?: LocationRequestMessageDto;

  @ApiPropertyOptional({ type: ReactionMessageDto, description: 'Content for type REACTION' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReactionMessageDto)
  reaction?: ReactionMessageDto;

  @ApiPropertyOptional({ type: [ContactCardDto], description: 'Content for type CONTACTS' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ContactCardDto)
  contacts?: ContactCardDto[];

  @ApiPropertyOptional({ type: FlowMessageDto, description: 'Content for type FLOW' })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowMessageDto)
  flow?: FlowMessageDto;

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
