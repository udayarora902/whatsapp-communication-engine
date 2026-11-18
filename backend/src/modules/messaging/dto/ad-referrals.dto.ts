import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsOptional } from 'class-validator';

export class AdReferralSummaryQueryDto {
  @ApiPropertyOptional({ description: 'First message at or after (ISO 8601). Default 30 days ago' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'First message before (ISO 8601). Default now' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}
