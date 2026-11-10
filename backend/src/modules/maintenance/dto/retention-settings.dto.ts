import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';
import { MESSAGES_DAYS_MAX, MESSAGES_DAYS_MIN } from '../retention-policy';

export class UpdateRetentionSettingsDto {
  @ApiProperty({
    nullable: true,
    minimum: MESSAGES_DAYS_MIN,
    maximum: MESSAGES_DAYS_MAX,
    description: 'Days to keep messages and message events. Null restores the platform default.',
  })
  @ValidateIf((dto: UpdateRetentionSettingsDto) => dto.messagesDays !== null)
  @IsInt()
  @Min(MESSAGES_DAYS_MIN)
  @Max(MESSAGES_DAYS_MAX)
  messagesDays!: number | null;
}
