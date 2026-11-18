import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  AB_MAX_DECIDE_MINUTES,
  AB_MAX_TEST_PERCENT,
  AB_MAX_VARIANTS,
  AB_MIN_DECIDE_MINUTES,
  AB_MIN_TEST_PERCENT,
  AB_MIN_VARIANTS,
  AB_VARIANT_KEYS,
  AB_WINNER_METRICS,
  AbVariantKey,
  AbWinnerMetric,
} from '../ab/campaign-ab.types';

export class AbVariantDto {
  @ApiProperty({ enum: AB_VARIANT_KEYS })
  @IsIn(AB_VARIANT_KEYS)
  key!: AbVariantKey;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ description: 'Approved template of the campaign channel' })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Falls back to the campaign variableMapping when omitted' })
  @IsOptional()
  @IsObject()
  variableMapping?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(512)
  mediaKey?: string;

  @ApiProperty({ minimum: 1, maximum: 100, description: 'Weights of all variants sum to 100' })
  @IsInt()
  @Min(1)
  @Max(100)
  weight!: number;
}

// Fields other than enabled are only validated when the test is enabled.
export class AbTestDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ type: [AbVariantDto] })
  @ValidateIf((o: AbTestDto) => o.enabled === true)
  @IsArray()
  @ArrayMinSize(AB_MIN_VARIANTS)
  @ArrayMaxSize(AB_MAX_VARIANTS)
  @ValidateNested({ each: true })
  @Type(() => AbVariantDto)
  variants?: AbVariantDto[];

  @ApiPropertyOptional({ minimum: AB_MIN_TEST_PERCENT, maximum: AB_MAX_TEST_PERCENT })
  @ValidateIf((o: AbTestDto) => o.enabled === true)
  @IsInt()
  @Min(AB_MIN_TEST_PERCENT)
  @Max(AB_MAX_TEST_PERCENT)
  testAudiencePercent?: number;

  @ApiPropertyOptional({ enum: AB_WINNER_METRICS })
  @ValidateIf((o: AbTestDto) => o.enabled === true)
  @IsIn(AB_WINNER_METRICS)
  winnerMetric?: AbWinnerMetric;

  @ApiPropertyOptional({ minimum: AB_MIN_DECIDE_MINUTES, maximum: AB_MAX_DECIDE_MINUTES })
  @ValidateIf((o: AbTestDto) => o.enabled === true)
  @IsInt()
  @Min(AB_MIN_DECIDE_MINUTES)
  @Max(AB_MAX_DECIDE_MINUTES)
  decideAfterMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoSendWinner?: boolean;
}

export class SelectWinnerDto {
  @ApiProperty({ enum: AB_VARIANT_KEYS })
  @IsIn(AB_VARIANT_KEYS)
  variantKey!: AbVariantKey;
}
