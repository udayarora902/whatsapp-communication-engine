import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class ProductMessageDto {
  @ApiProperty({ description: 'ProductCatalog id; resolved to the Meta catalog id' })
  @IsUUID()
  catalogId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(256)
  productRetailerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8192)
  body?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  footer?: string;
}

export class ProductSectionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  title!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(256, { each: true })
  productRetailerIds!: string[];
}

export class ProductListMessageDto {
  @ApiProperty({ description: 'ProductCatalog id; resolved to the Meta catalog id' })
  @IsUUID()
  catalogId!: string;

  @ApiProperty({ description: 'Text header, required by Meta' })
  @IsString()
  @MaxLength(1024)
  header!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(8192)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  footer?: string;

  @ApiProperty({ type: [ProductSectionDto], description: 'Up to 10 sections, 30 items in total' })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductSectionDto)
  sections!: ProductSectionDto[];
}

export class CatalogMessageDto {
  @ApiProperty()
  @IsString()
  @MaxLength(8192)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  footer?: string;

  @ApiPropertyOptional({ description: 'Product shown as the catalog thumbnail' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  thumbnailProductRetailerId?: string;
}
