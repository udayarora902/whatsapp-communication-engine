import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ManualTriggerDto {
  @ApiPropertyOptional({ description: 'Contact to bind the execution to' })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({
    description: 'Alternative to contactId; the contact is created when unknown',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneE164?: string;

  @ApiPropertyOptional({ description: 'Becomes event.payload inside the execution' })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Optional caller supplied key; repeated keys are skipped' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  dedupeKey?: string;
}
