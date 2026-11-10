import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class MfaCodeDto {
  @ApiProperty({ description: 'Six digit code from the authenticator app' })
  @Matches(/^\d{6}$/)
  code!: string;
}

export class DisableMfaDto {
  @ApiPropertyOptional({ description: 'Six digit code from the authenticator app' })
  @IsOptional()
  @Matches(/^\d{6}$/)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  recoveryCode?: string;

  @ApiPropertyOptional({ description: 'Required for accounts that have a password' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}
