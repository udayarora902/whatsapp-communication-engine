import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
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
import {
  MAX_BATCH_SIZE,
  MAX_THROTTLE_PER_SECOND,
  MIN_BATCH_SIZE,
  MIN_THROTTLE_PER_SECOND,
} from '../campaign-batching';
import { AbTestDto } from './ab-test.dto';

export class CampaignAudienceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  segmentId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsUUID('all', { each: true })
  contactIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tagIds?: string[];

  @ApiPropertyOptional({ description: 'Inline segment rules evaluated by the segments domain' })
  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;
}

export class CreateCampaignDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiProperty({ description: 'A CONNECTED channel of the organization' })
  @IsUUID()
  channelId!: string;

  @ApiPropertyOptional({ description: 'Approved template of the channel. Required for META_CLOUD' })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ type: CampaignAudienceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CampaignAudienceDto)
  audience?: CampaignAudienceDto;

  @ApiPropertyOptional({
    description:
      'Template variable name to Handlebars expression or literal. Body placeholders use their ' +
      'name (1, 2), header text placeholders header.<name>, url buttons button.<index>.<name>. ' +
      'Carousel cards use card.<card>.body.<name>, card.<card>.button.<index>.<name> and ' +
      'card.<card>.header (a storage key of this organization, signed at send time).',
    example: { first_name: '{{customer.first_name}}', code: 'WELCOME10' },
  })
  @IsOptional()
  @IsObject()
  variableMapping?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Storage key of the header media' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  mediaKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ minimum: MIN_THROTTLE_PER_SECOND, maximum: MAX_THROTTLE_PER_SECOND })
  @IsOptional()
  @IsInt()
  @Min(MIN_THROTTLE_PER_SECOND)
  @Max(MAX_THROTTLE_PER_SECOND)
  throttlePerSecond?: number;

  @ApiPropertyOptional({ minimum: MIN_BATCH_SIZE, maximum: MAX_BATCH_SIZE })
  @IsOptional()
  @IsInt()
  @Min(MIN_BATCH_SIZE)
  @Max(MAX_BATCH_SIZE)
  batchSize?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Rewrite outbound URLs into tracked links' })
  @IsOptional()
  @IsBoolean()
  trackLinks?: boolean;

  @ApiPropertyOptional({ type: AbTestDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AbTestDto)
  abTest?: AbTestDto;
}
