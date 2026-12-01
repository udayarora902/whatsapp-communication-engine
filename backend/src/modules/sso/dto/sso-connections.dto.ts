import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { SsoProtocol } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const URL_OPTIONS = { require_tld: false, require_protocol: true, protocols: ['https', 'http'] };

export class OidcSettingsDto {
  @ApiProperty({ example: 'https://acme.okta.com' })
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  issuer!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 255)
  clientId!: string;

  @ApiPropertyOptional({ description: 'Required on create; stored encrypted and never returned' })
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  clientSecret?: string;

  @ApiPropertyOptional({ default: ['openid', 'email', 'profile'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^[\x21-\x7e]{1,100}$/, { each: true })
  scopes?: string[];

  @ApiPropertyOptional({
    description: 'Test environments only: allow a provider on a private address',
  })
  @IsOptional()
  @IsBoolean()
  allowPrivateTargets?: boolean;
}

export class SamlSettingsDto {
  @ApiProperty()
  @IsString()
  @Length(1, 500)
  idpEntityId!: string;

  @ApiProperty()
  @IsUrl({ ...URL_OPTIONS, protocols: ['https'] })
  @MaxLength(1000)
  idpSsoUrl!: string;

  @ApiPropertyOptional({
    description:
      'PEM certificate (or public key) of the IdP signing key. Give this or idpCertificates',
  })
  @IsOptional()
  @IsString()
  @Length(100, 20000)
  idpCertificate?: string;

  @ApiPropertyOptional({
    description:
      'Every trusted IdP signing certificate, for key rollover. Replaces the stored set; a ' +
      'signature verifying against any unexpired certificate is accepted',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @Length(100, 20000, { each: true })
  idpCertificates?: string[];

  @ApiPropertyOptional({ description: 'IdP SingleLogoutService URL (HTTP-Redirect binding)' })
  @IsOptional()
  @IsUrl({ ...URL_OPTIONS, protocols: ['https'] })
  @MaxLength(1000)
  idpSloUrl?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  wantAssertionsSigned?: boolean;

  @ApiPropertyOptional({ description: 'Attribute name carrying the email, when not the NameID' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  emailAttribute?: string;
}

export class CreateSsoConnectionDto {
  @ApiProperty({ enum: SsoProtocol })
  @IsEnum(SsoProtocol)
  protocol!: SsoProtocol;

  @ApiProperty()
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiProperty({ example: ['acme.com'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(253, { each: true })
  domains!: string[];

  @ApiPropertyOptional({ default: 'read_only' })
  @IsOptional()
  @Matches(/^[a-z0-9_]{2,40}$/)
  defaultRoleKey?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoProvision?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  enforced?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Skip the app MFA challenge for SSO logins' })
  @IsOptional()
  @IsBoolean()
  trustIdpMfa?: boolean;

  @ApiPropertyOptional({ description: 'Members who may keep using passwords while enforced' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  breakGlassUserIds?: string[];

  @ApiPropertyOptional({ type: OidcSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OidcSettingsDto)
  oidc?: OidcSettingsDto;

  @ApiPropertyOptional({ type: SamlSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SamlSettingsDto)
  saml?: SamlSettingsDto;
}

export class UpdateOidcSettingsDto extends PartialType(OidcSettingsDto) {}

export class UpdateSamlSettingsDto extends PartialType(SamlSettingsDto) {}

export class UpdateSsoConnectionDto extends PartialType(
  OmitType(CreateSsoConnectionDto, ['protocol', 'oidc', 'saml'] as const),
) {
  @ApiPropertyOptional({ type: UpdateOidcSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateOidcSettingsDto)
  oidc?: UpdateOidcSettingsDto;

  @ApiPropertyOptional({ type: UpdateSamlSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSamlSettingsDto)
  saml?: UpdateSamlSettingsDto;
}
