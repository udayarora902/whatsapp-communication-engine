import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const SHORTCUT = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export class CreateSavedReplyDto {
  @ApiProperty({ description: 'Lowercase shortcut typed after a slash in the composer' })
  @Matches(SHORTCUT)
  shortcut!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @ApiProperty({ description: 'Handlebars body rendered with contact and agent context' })
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  body!: string;
}

export class UpdateSavedReplyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(SHORTCUT)
  shortcut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  body?: string;
}

export class RenderSavedReplyQueryDto {
  @ApiProperty()
  @IsUUID()
  conversationId!: string;
}
