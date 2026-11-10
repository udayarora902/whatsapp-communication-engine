import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ALL_PERMISSIONS } from '../../rbac/permissions.catalog';
import { TOOL_KEYS } from '../tools/tool-catalog';

export class UpdateAiAgentToolDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Tool configuration; secrets go in config.secrets and are encrypted at rest',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ALL_PERMISSIONS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsIn(ALL_PERMISSIONS, { each: true })
  permissions?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Optional JSON schema lite override for the tool input' })
  @IsOptional()
  @IsObject()
  inputSchema?: Record<string, unknown>;
}

export class CreateAiAgentToolDto extends UpdateAiAgentToolDto {
  @ApiProperty({ enum: TOOL_KEYS })
  @IsIn(TOOL_KEYS)
  toolKey!: string;
}
