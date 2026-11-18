import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ENGAGEMENT_OPERATORS, EngagementOperator } from '../../segments/rules/segment-rule.types';

export class RetargetCampaignDto {
  @ApiProperty({ enum: ENGAGEMENT_OPERATORS, description: 'Engagement with the source campaign' })
  @IsIn(ENGAGEMENT_OPERATORS)
  audience!: EngagementOperator;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ description: 'Approved template of the source campaign channel' })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  variableMapping?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledAt?: Date;
}

export class RetargetPreviewQueryDto {
  @ApiProperty({ enum: ENGAGEMENT_OPERATORS })
  @IsIn(ENGAGEMENT_OPERATORS)
  audience!: EngagementOperator;
}
