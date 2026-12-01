import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class CreateClientOrganizationDto {
  @ApiProperty()
  @IsString()
  @Length(2, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  @Length(2, 64)
  timezone?: string;

  @ApiPropertyOptional({ example: 'IN' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  country?: string;
}

export class DetachClientDto {
  @ApiPropertyOptional({
    description: 'Active member of the client who becomes owner when the client has none',
  })
  @IsOptional()
  @IsUUID()
  newOwnerUserId?: string;
}

export class AgencyBillingQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'UTC calendar month. Default current' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'period must be formatted as YYYY-MM' })
  period?: string;
}
