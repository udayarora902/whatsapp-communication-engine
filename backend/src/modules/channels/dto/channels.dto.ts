import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class ChannelSettingsDto {
  @ApiPropertyOptional({
    description: 'Outbound messages per second for this channel',
    default: 20,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  throttlePerSecond?: number;

  @ApiPropertyOptional({
    description: 'MOCK only: allow free form messages outside the 24h window',
  })
  @IsOptional()
  @IsBoolean()
  ignoreServiceWindow?: boolean;

  @ApiPropertyOptional({ description: 'MOCK only: force a channel status on health checks' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  mockStatus?: string;
}

export class CreateMetaChannelDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ description: 'WhatsApp Business Account id' })
  @IsString()
  @Matches(/^\d{5,32}$/)
  wabaId!: string;

  @ApiProperty({ description: 'Phone number id from the Cloud API' })
  @IsString()
  @Matches(/^\d{5,32}$/)
  phoneNumberId!: string;

  @ApiProperty({ description: 'System user or permanent access token. Stored encrypted.' })
  @IsString()
  @MinLength(20)
  @MaxLength(1024)
  accessToken!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  displayPhoneNumber?: string;

  @ApiPropertyOptional({ type: ChannelSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelSettingsDto)
  settings?: ChannelSettingsDto;
}

export class CreateMockChannelDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ description: 'Fake phone number id. Generated when omitted.' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{3,64}$/)
  externalId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  displayPhoneNumber?: string;

  @ApiPropertyOptional({ type: ChannelSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelSettingsDto)
  settings?: ChannelSettingsDto;
}

export class UpdateChannelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ type: ChannelSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelSettingsDto)
  settings?: ChannelSettingsDto;
}

export class RotateCredentialsDto {
  @ApiProperty({ description: 'New access token. Stored encrypted, never returned.' })
  @IsString()
  @MinLength(20)
  @MaxLength(1024)
  accessToken!: string;
}

export class ChannelSettingsPatchDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}
