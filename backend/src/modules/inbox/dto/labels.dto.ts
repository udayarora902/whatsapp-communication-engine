import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const COLOR = /^#[0-9a-fA-F]{6}$/;

export class CreateLabelDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @ApiPropertyOptional({ example: '#1f77b4' })
  @IsOptional()
  @Matches(COLOR)
  color?: string;
}

export class UpdateLabelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ example: '#1f77b4' })
  @IsOptional()
  @Matches(COLOR)
  color?: string | null;
}
