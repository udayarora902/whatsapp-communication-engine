import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

const UTM_VALUE = /^[\w .\-+%/:]+$/;

export class UtmDto {
  @ApiPropertyOptional({ example: 'newsletter' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(UTM_VALUE)
  source?: string;

  @ApiPropertyOptional({ example: 'whatsapp' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(UTM_VALUE)
  medium?: string;

  @ApiPropertyOptional({ example: 'diwali-sale' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(UTM_VALUE)
  campaign?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(UTM_VALUE)
  term?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(UTM_VALUE)
  content?: string;
}

export class CreateLinkDto {
  @ApiProperty({ example: 'https://shop.example.com/sale' })
  @IsString()
  @MaxLength(2048)
  targetUrl!: string;

  @ApiPropertyOptional({ type: UtmDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UtmDto)
  utm?: UtmDto;

  @ApiPropertyOptional({ description: 'ISO 8601 expiry; the short link returns 404 afterwards' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class ListLinksQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ description: 'Created at or after (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: 'Created before (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class LinkSummaryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  campaignId?: string;
}
