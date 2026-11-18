import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrganizationKind } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class AdminOrganizationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Matches organization name or slug, case insensitive' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class AdminUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Case insensitive substring of the email address' })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;
}

export class AdminReasonDto {
  @ApiPropertyOptional({ description: 'Recorded in the audit log' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminOrganizationKindDto extends AdminReasonDto {
  @ApiProperty({ enum: OrganizationKind })
  @IsEnum(OrganizationKind)
  kind!: OrganizationKind;
}

export class AdminEvolutionDto extends AdminReasonDto {
  @ApiProperty({ description: 'Allow the unofficial Evolution WhatsApp adapter (ADR 0004)' })
  @IsBoolean()
  enabled!: boolean;
}
