import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TemplateParameterType } from '../messaging.contracts';

const PARAMETER_TYPES: TemplateParameterType[] = [
  'text',
  'image',
  'video',
  'document',
  'payload',
  'currency',
  'date_time',
  'coupon_code',
  'action',
  'limited_time_offer',
  'product',
];

const COMPONENT_TYPES = ['header', 'body', 'button', 'carousel', 'limited_time_offer'] as const;

export class TemplateProductSectionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  title!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  productRetailerIds!: string[];
}

export class TemplateActionDto {
  @ApiPropertyOptional({ description: 'Flow button token; generated when omitted' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  flowToken?: string;

  @ApiPropertyOptional({ description: 'Initial data passed to the first flow screen' })
  @IsOptional()
  @IsObject()
  flowActionData?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  thumbnailProductRetailerId?: string;

  @ApiPropertyOptional({ type: [TemplateProductSectionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TemplateProductSectionDto)
  sections?: TemplateProductSectionDto[];
}

export class TemplateProductRefDto {
  @ApiProperty({ description: 'Meta catalog id' })
  @IsString()
  @MaxLength(64)
  catalogId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  productRetailerId!: string;
}

export class TemplateParameterDto {
  @ApiProperty({ enum: PARAMETER_TYPES })
  @IsIn(PARAMETER_TYPES)
  type!: TemplateParameterType;

  @ApiPropertyOptional({ description: 'Required for every type except action and product' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  value: string = '';

  @ApiPropertyOptional({ type: TemplateActionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TemplateActionDto)
  action?: TemplateActionDto;

  @ApiPropertyOptional({ type: TemplateProductRefDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TemplateProductRefDto)
  product?: TemplateProductRefDto;
}

export class TemplateCardDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(9)
  cardIndex!: number;

  // Declared lazily because cards nest the component DTO declared below.
  @ApiProperty({ type: () => [TemplateComponentDto] })
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentDto)
  components!: TemplateComponentDto[];
}

export class TemplateComponentDto {
  @ApiProperty({ enum: COMPONENT_TYPES })
  @IsIn(COMPONENT_TYPES)
  type!: (typeof COMPONENT_TYPES)[number];

  @ApiPropertyOptional({
    description: 'Button sub type: quick_reply, url, copy_code, flow, catalog or mpm',
  })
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

  @ApiPropertyOptional({ type: [TemplateParameterDto], description: 'Empty for carousel' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TemplateParameterDto)
  parameters: TemplateParameterDto[] = [];

  @ApiPropertyOptional({ type: [TemplateCardDto], description: 'Carousel cards' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TemplateCardDto)
  cards?: TemplateCardDto[];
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
