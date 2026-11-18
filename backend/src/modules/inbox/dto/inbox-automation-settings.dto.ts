import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const OPEN_CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLOSE_CLOCK = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export class BusinessIntervalDto {
  @ApiProperty({ example: '09:00' })
  @Matches(OPEN_CLOCK, { message: 'open must be HH:mm' })
  open!: string;

  @ApiProperty({
    example: '18:00',
    description: 'A close at or before the open is an overnight interval ending the next day',
  })
  @Matches(CLOSE_CLOCK, { message: 'close must be HH:mm or 24:00' })
  close!: string;
}

function dayIntervals() {
  return [
    IsOptional(),
    IsArray(),
    ArrayMaxSize(6),
    ValidateNested({ each: true }),
    Type(() => BusinessIntervalDto),
  ];
}

function applyAll(decorators: PropertyDecorator[]): PropertyDecorator {
  return (target, key) => decorators.forEach((d) => d(target, key));
}

export class WeeklyHoursDto {
  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  mon?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  tue?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  wed?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  thu?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  fri?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  sat?: BusinessIntervalDto[];

  @ApiPropertyOptional({ type: [BusinessIntervalDto] })
  @applyAll(dayIntervals())
  sun?: BusinessIntervalDto[];
}

export class HolidayDto {
  @ApiProperty({ example: '2026-12-25' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name!: string;
}

export class BusinessHoursDto {
  @ApiPropertyOptional({ description: 'IANA timezone, defaults to the organization timezone' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string | null;

  @ApiProperty({ type: WeeklyHoursDto })
  @ValidateNested()
  @Type(() => WeeklyHoursDto)
  weekly!: WeeklyHoursDto;

  @ApiPropertyOptional({ type: [HolidayDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => HolidayDto)
  holidays?: HolidayDto[];
}

export class AwayMessageDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ description: 'Handlebars text rendered with the contact context' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ default: 240, minimum: 1, maximum: 10080 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10080)
  cooldownMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  skipWhenAgentOnline?: boolean;
}

export class GreetingMessageDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;
}

export class CsatSettingsDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  sendOnResolve?: boolean;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 1440 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  delayMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  question?: string;

  @ApiPropertyOptional({ enum: ['stars_5', 'thumbs'] })
  @IsOptional()
  @IsIn(['stars_5', 'thumbs'])
  scale?: 'stars_5' | 'thumbs';

  @ApiPropertyOptional({ description: 'When set, customers are asked for a comment after rating' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  commentPrompt?: string | null;

  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  expiresAfterHours?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  excludeTeamIds?: string[];
}
