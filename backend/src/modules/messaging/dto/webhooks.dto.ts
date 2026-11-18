import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

// Simplified inbound payload for the mock webhook. It is expanded into a Meta shaped body by the
// MockProvider so the processor exercises the real parser.
export class MockInboundMessageDto {
  @ApiProperty({ description: 'Sender phone, E.164 or digits only' })
  @IsString()
  @Matches(/^\+?\d{6,15}$/)
  from!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ enum: ['text', 'image', 'location', 'interactive'], default: 'text' })
  @IsOptional()
  @IsIn(['text', 'image', 'location', 'interactive'])
  type?: 'text' | 'image' | 'location' | 'interactive';

  @ApiPropertyOptional({ description: 'Raw Meta interactive object for type interactive' })
  @IsOptional()
  @IsObject()
  interactive?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Raw Meta referral object (Click to WhatsApp ads)' })
  @IsOptional()
  @IsObject()
  referral?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Provider id of the message being replied to' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  contextProviderMessageId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  profileName?: string;

  @ApiPropertyOptional({ description: 'Provider message id to force, useful for dedupe tests' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  providerMessageId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mediaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;
}

export class MockStatusUpdateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  providerMessageId!: string;

  @ApiProperty({ enum: ['sent', 'delivered', 'read', 'failed'] })
  @IsIn(['sent', 'delivered', 'read', 'failed'])
  status!: 'sent' | 'delivered' | 'read' | 'failed';

  @ApiPropertyOptional({ description: 'Meta error code when status is failed' })
  @IsOptional()
  @IsInt()
  errorCode?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  errorMessage?: string;
}
