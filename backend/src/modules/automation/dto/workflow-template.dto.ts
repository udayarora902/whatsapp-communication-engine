import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class InstallWorkflowTemplateDto {
  @ApiPropertyOptional({
    description: 'Values for the template inputs listed by GET /automations/templates',
    example: { channelId: '00000000-0000-0000-0000-000000000000', templateName: 'cod_confirm' },
  })
  @IsOptional()
  @IsObject()
  inputs?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Workflow name; defaults to the template name' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;
}
