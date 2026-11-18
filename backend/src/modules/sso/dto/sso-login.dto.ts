import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

export class SsoEmailQueryDto {
  @ApiProperty()
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class SsoExchangeDto {
  @ApiProperty({ description: 'One time code from the /sso/complete redirect' })
  @Matches(/^[A-Za-z0-9_-]{20,100}$/)
  code!: string;

  @ApiProperty({ description: 'The state returned by /auth/sso/start, kept by the browser' })
  @IsString()
  @Length(16, 200)
  state!: string;
}
