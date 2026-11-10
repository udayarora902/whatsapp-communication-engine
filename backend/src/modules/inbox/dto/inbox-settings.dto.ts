import { ApiPropertyOptional } from '@nestjs/swagger';
import { AssignmentStrategy } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class AssignmentRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  channelId?: string;

  @ApiPropertyOptional({ description: 'Case insensitive substring matched against the message' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  keyword?: string;

  @IsUUID()
  teamId!: string;

  @ApiPropertyOptional({ enum: Object.values(AssignmentStrategy) })
  @IsOptional()
  @IsEnum(AssignmentStrategy)
  strategy?: AssignmentStrategy;
}

export class UpdateInboxSettingsDto {
  @ApiPropertyOptional({ description: 'Team receiving conversations no rule matched' })
  @IsOptional()
  @IsUUID()
  defaultTeamId?: string | null;

  @ApiPropertyOptional({ type: [AssignmentRuleDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AssignmentRuleDto)
  assignmentRules?: AssignmentRuleDto[];

  @ApiPropertyOptional({ minimum: 1, maximum: 10080 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10080)
  firstResponseSlaMinutes?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 43200 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(43200)
  resolutionSlaMinutes?: number | null;
}
