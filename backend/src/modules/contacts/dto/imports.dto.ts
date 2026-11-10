import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OptInStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const IMPORT_CONTACT_FIELDS = [
  'phone',
  'email',
  'firstName',
  'lastName',
  'fullName',
  'externalId',
  'source',
  'locale',
  'timezone',
  'city',
  'country',
] as const;

export type ImportContactField = (typeof IMPORT_CONTACT_FIELDS)[number];

// The mapping travels as a JSON string inside the multipart body and is validated by hand with
// class-validator, so it is a plain DTO class like every other request payload.
export class ImportMappingDto {
  @ApiProperty({
    type: Object,
    description:
      'CSV column header to target. Targets are contact fields (phone, email, firstName, ...) or attributes written as attr.<key>',
  })
  @IsObject()
  columns!: Record<string, string>;

  @ApiPropertyOptional({ description: 'ISO country used for phone numbers without a country code' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  defaultCountry?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  tagNames?: string[];

  @ApiPropertyOptional({ enum: OptInStatus })
  @IsOptional()
  @IsEnum(OptInStatus)
  optInStatus?: OptInStatus;

  @ApiPropertyOptional({
    default: false,
    description: 'Update contacts whose phone already exists',
  })
  @IsOptional()
  @IsBoolean()
  updateExisting?: boolean;

  @ApiPropertyOptional({ default: ',' })
  @IsOptional()
  @IsString()
  @MaxLength(1)
  delimiter?: string;
}

export class ListImportsQueryDto extends PaginationQueryDto {}

// Multer attaches this shape to the request. Declaring it locally avoids a dependency on the
// multer type package while keeping the controller strictly typed.
export interface UploadedCsvFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ImportRowError {
  row: number;
  message: string;
}

export const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const IMPORT_BATCH_SIZE = 500;
export const IMPORT_MAX_STORED_ERRORS = 500;
