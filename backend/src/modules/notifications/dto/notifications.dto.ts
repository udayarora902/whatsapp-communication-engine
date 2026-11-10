import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListNotificationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Only unread notifications when true' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unread?: boolean;

  @ApiPropertyOptional({ description: 'Filter by type prefix, for example billing.' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  type?: string;
}

export class UpdateNotificationPreferencesDto {
  @ApiProperty({
    type: [String],
    description:
      'Notification types whose email copy is muted. A trailing period mutes a whole family, ' +
      'for example billing. Security types cannot be muted.',
    example: ['billing.usage_threshold', 'integration.'],
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  @Matches(/^[a-z0-9_.]+$/, { each: true })
  emailDisabledTypes!: string[];
}
