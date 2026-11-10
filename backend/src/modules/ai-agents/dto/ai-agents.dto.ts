import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const AGENT_PROVIDERS = ['anthropic', 'openai', 'gemini', 'mock'] as const;

export class ResponseRulesDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  allowedTopics?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  forbiddenTopics?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  mustIncludeDisclaimer?: string;

  @ApiPropertyOptional({ default: 1000 })
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(4000)
  maxMessageLength?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  fallbackMessage?: string;
}

export class EscalationRulesDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  keywords?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  onToolFailure?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  afterTurns?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  onLowConfidence?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;
}

export class AgentSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoHandleNewConversations?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  channelIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  greeting?: string;

  @ApiPropertyOptional({
    description: 'Monthly spend cap for this agent in micros of a USD (1 USD = 1000000)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  monthlyBudgetMicros?: number;

  @ApiPropertyOptional({
    description: 'Mask emails, phone numbers and card numbers before text is sent to the model',
  })
  @IsOptional()
  @IsBoolean()
  redactPii?: boolean;
}

export class UpdateAiAgentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: AGENT_PROVIDERS })
  @IsOptional()
  @IsIn(AGENT_PROVIDERS)
  provider?: string;

  @ApiPropertyOptional({ description: 'Model id, for example claude-sonnet-5-5' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  model?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20_000)
  instructions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  personality?: string;

  @ApiPropertyOptional({ default: 'en' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  @ApiPropertyOptional({ default: 0.3 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  temperature?: number;

  @ApiPropertyOptional({ default: 1024 })
  @IsOptional()
  @IsInt()
  @Min(64)
  @Max(8192)
  maxOutputTokens?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxTurnsPerConversation?: number;

  @ApiPropertyOptional({ type: ResponseRulesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ResponseRulesDto)
  responseRules?: ResponseRulesDto;

  @ApiPropertyOptional({ type: EscalationRulesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EscalationRulesDto)
  escalationRules?: EscalationRulesDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  knowledgeSourceIds?: string[];

  @ApiPropertyOptional({ type: AgentSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AgentSettingsDto)
  settings?: AgentSettingsDto;
}

export class CreateAiAgentDto extends UpdateAiAgentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  declare name: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(20_000)
  declare instructions: string;
}

export class PlaygroundMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content!: string;
}

export class PlaygroundRequestDto {
  @ApiProperty({ type: [PlaygroundMessageDto] })
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => PlaygroundMessageDto)
  messages!: PlaygroundMessageDto[];
}

export class MetricsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  from?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  to?: Date;
}
