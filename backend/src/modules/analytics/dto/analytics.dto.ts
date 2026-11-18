import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ description: 'ISO 8601 start (inclusive), defaults to 30 days ago' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 end (exclusive), defaults to now' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  channelId?: string;
}

export class TimeseriesQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ enum: ['day', 'hour'], default: 'day' })
  @IsOptional()
  @IsIn(['day', 'hour'])
  interval: 'day' | 'hour' = 'day';
}

export class FunnelQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ description: 'Funnel for one campaign over its lifetime' })
  @IsOptional()
  @IsUUID()
  campaignId?: string;
}

export class ExportQueryDto extends AnalyticsRangeQueryDto {
  @ApiProperty({ enum: ['overview', 'campaigns', 'agents'] })
  @IsIn(['overview', 'campaigns', 'agents'])
  report!: 'overview' | 'campaigns' | 'agents';

  @ApiPropertyOptional({ enum: ['csv'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv'])
  format = 'csv' as const;
}

export class ScheduledReportsDto {
  @ApiProperty()
  @IsBoolean()
  weekly!: boolean;

  @ApiProperty({ type: [String], description: 'User ids of organization members' })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  recipients!: string[];
}
