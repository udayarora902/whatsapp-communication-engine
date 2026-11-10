import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TemplateCategory, TemplateStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class CreateTemplateDto {
  @ApiProperty()
  @IsUUID()
  channelId!: string;

  @ApiProperty({ description: 'Lowercase letters, digits and underscores, as required by Meta' })
  @IsString()
  @Matches(/^[a-z0-9_]{1,512}$/)
  name!: string;

  @ApiProperty({ example: 'en_US' })
  @IsString()
  @Matches(/^[a-z]{2,3}(_[A-Z]{2})?$/)
  language!: string;

  @ApiProperty({ enum: TemplateCategory })
  @IsEnum(TemplateCategory)
  category!: TemplateCategory;

  @ApiProperty({
    description: 'Meta template components (HEADER, BODY, FOOTER, BUTTONS)',
    type: [Object],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  components!: Record<string, unknown>[];
}

export class ListTemplatesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  channelId?: string;

  @ApiPropertyOptional({ enum: TemplateStatus })
  @IsOptional()
  @IsEnum(TemplateStatus)
  status?: TemplateStatus;

  @ApiPropertyOptional({ enum: TemplateCategory })
  @IsOptional()
  @IsEnum(TemplateCategory)
  category?: TemplateCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  @ApiPropertyOptional({ description: 'Case insensitive name search' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class SyncTemplatesDto {
  @ApiProperty()
  @IsUUID()
  channelId!: string;
}
