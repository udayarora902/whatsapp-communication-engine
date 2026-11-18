import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';

export class GrowthSummaryQueryDto {
  @ApiPropertyOptional({ description: 'Inclusive start, ISO 8601. Defaults to 30 days before to.' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: 'Inclusive end, ISO 8601. Defaults to now.' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}
