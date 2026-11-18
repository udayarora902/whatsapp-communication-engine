import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ALLOWED_ORIGIN_PATTERN, normalizeAllowedOrigin } from '../common/origin-match';
import { HEX_COLOR_PATTERN } from '../widgets/widget-settings';

export class OptInFormDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: ['name', 'email'], isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['name', 'email'], { each: true })
  fields?: Array<'name' | 'email'>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  consentText?: string;
}

export class WidgetSettingsDto {
  @ApiPropertyOptional({ enum: ['left', 'right'] })
  @IsOptional()
  @IsIn(['left', 'right'])
  position?: 'left' | 'right';

  @ApiPropertyOptional({ example: '#25D366' })
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOR_PATTERN, { message: 'brandColor must be a hex color such as #25D366' })
  brandColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  greetingText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  prefilledText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  ctaLabel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showOnMobile?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showOnDesktop?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 120 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  delaySeconds?: number;

  @ApiPropertyOptional({ type: OptInFormDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OptInFormDto)
  optInForm?: OptInFormDto;

  @ApiPropertyOptional({ type: [String], description: 'Tags applied to contacts from this widget' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(60, { each: true })
  tagNames?: string[];
}

export class CreateWidgetDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @IsUUID()
  channelId!: string;

  @ApiProperty({ type: [String], example: ['https://shop.example.com', 'https://*.example.com'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? normalizeAllowedOrigin(v) : v))
      : value,
  )
  @IsString({ each: true })
  @Matches(ALLOWED_ORIGIN_PATTERN, {
    each: true,
    message: 'allowedOrigins must be https origins, optionally with a leading *. wildcard',
  })
  allowedOrigins!: string[];

  @ApiPropertyOptional({ type: WidgetSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => WidgetSettingsDto)
  settings?: WidgetSettingsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateWidgetDto extends PartialType(CreateWidgetDto) {}

export class WidgetScriptQueryDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  key!: string;
}

// The widget posts form encoded data to stay a CORS simple request, so booleans arrive as text.
export class WidgetOptInDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiProperty({ enum: [true] })
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  @Equals(true, { message: 'consent must be true' })
  consent!: boolean;
}
