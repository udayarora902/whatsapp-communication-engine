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

export class ReactionMessageDto {
  @ApiProperty({ description: 'Id of the message to react to, in the same conversation' })
  @IsUUID()
  messageId!: string;

  @ApiProperty({ description: 'A single emoji; an empty string removes the reaction' })
  @IsString()
  @MaxLength(64)
  emoji!: string;
}

export class ContactNameDto {
  @ApiProperty()
  @IsString()
  @MaxLength(512)
  formattedName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  middleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  prefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  suffix?: string;
}

export class ContactPhoneDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  phone!: string;

  @ApiPropertyOptional({ example: 'CELL' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  waId?: string;
}

export class ContactEmailDto {
  @ApiProperty()
  @IsString()
  @MaxLength(320)
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  type?: string;
}

export class ContactOrgDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  company?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  title?: string;
}

export class ContactUrlDto {
  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  type?: string;
}

export class ContactAddressDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(512) street?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) zip?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8) countryCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) type?: string;
}

export class ContactCardDto {
  @ApiProperty({ type: ContactNameDto })
  @ValidateNested()
  @Type(() => ContactNameDto)
  name!: ContactNameDto;

  @ApiPropertyOptional({ type: [ContactPhoneDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContactPhoneDto)
  phones?: ContactPhoneDto[];

  @ApiPropertyOptional({ type: [ContactEmailDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContactEmailDto)
  emails?: ContactEmailDto[];

  @ApiPropertyOptional({ type: ContactOrgDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContactOrgDto)
  org?: ContactOrgDto;

  @ApiPropertyOptional({ type: [ContactUrlDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContactUrlDto)
  urls?: ContactUrlDto[];

  @ApiPropertyOptional({ type: [ContactAddressDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ContactAddressDto)
  addresses?: ContactAddressDto[];

  @ApiPropertyOptional({ description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  birthday?: string;
}
