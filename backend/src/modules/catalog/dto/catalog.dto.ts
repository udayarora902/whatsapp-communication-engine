import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CatalogSource } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const CREATABLE_SOURCES = [CatalogSource.MANUAL, CatalogSource.SHOPIFY] as const;

export class CreateCatalogDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: CREATABLE_SOURCES })
  @IsIn(CREATABLE_SOURCES)
  source!: (typeof CREATABLE_SOURCES)[number];

  @ApiPropertyOptional({ description: 'Required for SHOPIFY: a connected Shopify integration' })
  @IsOptional()
  @IsUUID()
  integrationId?: string;

  @ApiPropertyOptional({ default: 'INR', description: 'ISO 4217 code' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
}

export class UpdateCatalogDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
}

export class LinkMetaCatalogDto {
  @ApiProperty({ description: 'A META_CLOUD channel of this organization' })
  @IsUUID()
  channelId!: string;

  @ApiProperty({ description: 'The Meta commerce catalog id' })
  @Matches(/^\d{5,25}$/)
  metaCatalogId!: string;
}

export class MetaSyncDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isCatalogVisible?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isCartEnabled?: boolean;
}

export class ListCatalogsQueryDto extends PaginationQueryDto {}
