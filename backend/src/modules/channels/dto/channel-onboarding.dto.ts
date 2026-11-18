import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ChannelSettingsDto } from './channels.dto';

export class EmbeddedSignupDto {
  @ApiProperty({ description: 'Authorization code returned by the Facebook JS SDK login dialog' })
  @IsString()
  @MinLength(10)
  @MaxLength(2048)
  code!: string;

  @ApiPropertyOptional({
    description: 'WABA id from the signup session event. Defaults to the shared WABA.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{5,32}$/)
  wabaId?: string;

  @ApiPropertyOptional({
    description: 'Phone number id to connect. Required when the WABA has several.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{5,32}$/)
  phoneNumberId?: string;

  @ApiPropertyOptional({
    description:
      'Existing six digit two step verification PIN. Send it when a previous attempt returned TWO_STEP_PIN_REQUIRED; the same code can be reused for ten minutes.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/)
  pin?: string;

  @ApiPropertyOptional({ description: 'Channel name. Defaults to the verified business name.' })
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

export class CreateEvolutionChannelDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({
    description:
      'Must be true. Evolution channels are unofficial WhatsApp connections that can be banned without notice.',
  })
  @IsBoolean()
  @Equals(true)
  acknowledgeUnofficial!: boolean;

  @ApiPropertyOptional({ type: ChannelSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelSettingsDto)
  settings?: ChannelSettingsDto;
}
